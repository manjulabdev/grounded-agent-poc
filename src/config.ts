// All settings come from environment variables, so the same build runs
// fully offline (tests, CI) or against real services and Claude.
export type LlmProvider = 'offline' | 'anthropic';

function provider(): LlmProvider {
  const v = process.env.LLM_PROVIDER;
  if (v === 'anthropic' || v === 'offline') return v;
  return process.env.ANTHROPIC_API_KEY ? 'anthropic' : 'offline';
}

export const config = {
  llmProvider: provider(),
  model: process.env.CLAUDE_MODEL ?? 'claude-opus-5-5',
  opensearchUrl: process.env.OPENSEARCH_URL,
  opensearchIndex: process.env.OPENSEARCH_INDEX ?? 'policy-chunks',
  redisUrl: process.env.REDIS_URL,
  mongoUrl: process.env.MONGO_URL,
  auditFile: process.env.AUDIT_FILE ?? 'data/audit.jsonl',
  corpusDir: process.env.CORPUS_DIR ?? 'data/corpus',
  feeFile: process.env.FEE_FILE ?? 'data/fee-schedule.json',
  port: Number(process.env.PORT ?? 3000),
  maxAgentTurns: Number(process.env.MAX_AGENT_TURNS ?? 6),
  seedOnStart: process.env.SEED_ON_START !== 'false',
};
