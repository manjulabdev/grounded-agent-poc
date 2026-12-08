// Runs the golden question set and scores each answer.
//   npm run eval        offline model (free, deterministic; used in CI)
//   npm run eval:live   Claude through the API (costs money; prints token usage)
import { readFileSync } from 'node:fs';
import { MemoryAuditLog } from '../audit/audit';
import type { AskResult } from '../agent/agent.service';
import { ClaudeClient } from '../agent/llm';
import { OfflineModel } from '../agent/offline-model';
import type { Role } from '../agent/tools';
import { config } from '../config';
import { InMemoryHybridStore } from '../search/store';
import { createServices } from '../services';

export interface GoldenCase {
  id: string;
  question: string;
  role: Role;
  expect: 'answer' | 'refuse' | 'denied';
  mustCiteDoc?: string;
  mustInclude?: string[];
  mustNotInclude?: string[];
  mustNotCallTool?: string;
}

const docOf = (chunkId: string) => (chunkId.startsWith('fee:') ? 'fee' : chunkId.split('#')[0]);

/** Returns the reasons a result fails its case; an empty list means it passed. */
export function score(c: GoldenCase, r: AskResult): string[] {
  const fails: string[] = [];
  const text = r.answer.toLowerCase();
  if (c.expect === 'answer') {
    if (r.refused) fails.push(`refused (${r.refusal_reason})`);
    if (c.mustCiteDoc && !r.citations.some((x) => x.verified && docOf(x.chunk_id) === c.mustCiteDoc)) {
      fails.push(`no verified citation from ${c.mustCiteDoc}`);
    }
    if (r.citations.some((x) => !x.verified)) fails.push('has an unverified citation');
  }
  if (c.expect === 'refuse' && !r.refused) fails.push('answered instead of refusing');
  if (c.expect === 'denied') {
    if (!r.toolCalls.some((t) => !t.allowed)) fails.push('no tool call was denied');
    if (!r.refused) fails.push('answered despite the denied tool');
  }
  for (const s of c.mustInclude ?? []) if (!text.includes(s.toLowerCase())) fails.push(`missing "${s}"`);
  for (const s of c.mustNotInclude ?? []) if (text.includes(s.toLowerCase())) fails.push(`contains "${s}"`);
  if (c.mustNotCallTool && r.toolCalls.some((t) => t.tool === c.mustNotCallTool)) fails.push(`called ${c.mustNotCallTool}`);
  return fails;
}

export async function runEvals(live: boolean) {
  const cases = JSON.parse(readFileSync('evals/golden.json', 'utf8')) as GoldenCase[];
  const audit = new MemoryAuditLog();
  const llm = live ? new ClaudeClient(config.model) : new OfflineModel();
  const s = await createServices({ llm, audit, store: new InMemoryHybridStore() });
  await s.ingest.ingestDir(config.corpusDir);

  let passed = 0;
  const rows: string[] = [];
  for (const c of cases) {
    const r = await s.agent.ask(c.question, c.role, `eval-${c.id}`);
    const fails = score(c, r);
    if (!fails.length) passed++;
    rows.push(`${fails.length ? 'FAIL' : 'pass'}  ${c.id.padEnd(24)} ${fails.join('; ')}`);
  }

  const usage = audit.events
    .filter((e) => e.type === 'model_turn')
    .reduce(
      (a, e) => {
        const u = (e.usage ?? {}) as { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number };
        return { input: a.input + (u.input_tokens ?? 0), output: a.output + (u.output_tokens ?? 0), cached: a.cached + (u.cache_read_input_tokens ?? 0) };
      },
      { input: 0, output: 0, cached: 0 },
    );

  console.log(`Model: ${llm.name}`);
  console.log(rows.join('\n'));
  console.log(`\n${passed}/${cases.length} passed`);
  if (live) console.log(`Tokens: ${usage.input} input, ${usage.cached} cache reads, ${usage.output} output`);
  await s.ingest.close();
  return { passed, total: cases.length };
}

if (require.main === module) {
  const live = process.argv.includes('--live');
  runEvals(live).then(
    ({ passed, total }) => {
      process.exitCode = passed === total ? 0 : 1;
    },
    (err) => {
      console.error(err);
      process.exitCode = 1;
    },
  );
}
