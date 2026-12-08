import { readFileSync } from 'node:fs';
import { createMongoAuditLog, JsonlAuditLog, type AuditLog } from './audit/audit';
import { AgentService, type FeeEntry } from './agent/agent.service';
import { ClaudeClient, type LlmClient } from './agent/llm';
import { OfflineModel } from './agent/offline-model';
import { config } from './config';
import { IngestService } from './ingest/ingest.service';
import { createOpenSearchStore } from './search/opensearch.store';
import { InMemoryHybridStore, type SearchStore } from './search/store';

export interface Services {
  store: SearchStore;
  audit: AuditLog;
  ingest: IngestService;
  agent: AgentService;
  llm: LlmClient;
}

export const SERVICES = Symbol('SERVICES');

/** Wires the app from config. Each external service is used only when its URL is set. */
export async function createServices(overrides: Partial<Pick<Services, 'llm' | 'audit' | 'store'>> = {}): Promise<Services> {
  const store = overrides.store ?? (config.opensearchUrl ? await createOpenSearchStore(config.opensearchUrl, config.opensearchIndex) : new InMemoryHybridStore());
  const audit = overrides.audit ?? (config.mongoUrl ? await createMongoAuditLog(config.mongoUrl) : new JsonlAuditLog(config.auditFile));
  const ingest = new IngestService(store, audit);
  await ingest.init(config.redisUrl);
  const fees = JSON.parse(readFileSync(config.feeFile, 'utf8')) as Record<string, FeeEntry>;
  const llm = overrides.llm ?? (config.llmProvider === 'anthropic' ? new ClaudeClient(config.model) : new OfflineModel());
  const agent = new AgentService(llm, store, audit, fees, config.maxAgentTurns);
  return { store, audit, ingest, agent, llm };
}
