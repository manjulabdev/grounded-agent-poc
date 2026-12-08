# Grounded agent PoC

![Animated terminal recording of npm run demo: a cited answer, a role-blocked tool call, a refusal, a flagged prompt injection and a caught made-up quote](docs/demo.svg)

<sub>Real output of `npm run demo` (offline model), replayed as an animation.</sub>

A small NestJS + TypeScript service that answers staff questions from a practice's own documents. It is built around four guarantees:

- **Grounded answers.** Every answer carries citations. The service checks each quote word for word against the passages it retrieved. An answer it can't support becomes a refusal.
- **Code-level permissions.** The model can ask for any tool, but the service decides by user role whether the call runs.
- **Prompt-injection handling.** Retrieved text is scanned. Passages that try to instruct the model are flagged and can never count as evidence.
- **Audit trail.** Every request, model turn, tool call, denial and answer is logged with personal data redacted, and is retrievable by request id.

It also includes a golden evaluation set that runs in CI.

The sample documents are **synthetic** (a fictional clinic, made-up service codes). See [docs/architecture.md](docs/architecture.md) for the diagram and design choices.

## Stack

| Part | Stack |
|---|---|
| Model | Claude (`claude-opus-5-5`) via the official `@anthropic-ai/sdk`, with strict tool schemas and server-side fallbacks |
| API | NestJS 11 on Node.js 22 |
| Search | OpenSearch (BM25 + k-NN), or an in-memory equivalent, merged with reciprocal rank fusion |
| Ingestion queue | BullMQ on Redis, or an in-process queue with the same retry contract |
| Audit log | MongoDB, or a JSON Lines file |

Each external service is used only when its URL is set. With none set, everything runs in memory.

## Run it

```bash
npm install
npm test            # unit tests + agent-loop tests + golden set (offline, no API key)
npm run eval        # golden set report, offline model
npm run demo        # narrated walk-through of every guarantee (add -- --step to pause between scenes)
npm run dev         # API on http://localhost:3000, sample documents loaded at start
```

With Claude:

```bash
ant auth login      # or set ANTHROPIC_API_KEY
LLM_PROVIDER=anthropic npm run dev
LLM_PROVIDER=anthropic npm run eval:live   # makes real API calls; prints token usage
```

With real backing services:

```bash
docker compose up -d
OPENSEARCH_URL=http://localhost:9200 REDIS_URL=redis://localhost:6379 \
MONGO_URL=mongodb://localhost:27017/grounded_agent npm run dev
```

## API

| Method | Path | Body | Returns |
|---|---|---|---|
| POST | `/ask` | `{ "question": "...", "role": "front_desk" \| "biller" \| "admin" }` | answer, citations (each with `verified`), refused, refusal_reason, toolCalls, flaggedChunks, requestId |
| POST | `/documents` | `{ "docId": "...", "markdown": "..." }` | `202` with a job id; indexing runs in the queue |
| GET | `/audit/:requestId` | | every logged step of that request |
| GET | `/health` | | model name and chunk count |

```bash
curl -s localhost:3000/ask -H 'content-type: application/json' \
  -d '{"question":"How far in advance must we request prior authorization for an MRI?","role":"front_desk"}'
```

## Evaluation

`evals/golden.json` holds 12 cases:

- answerable questions, each with a required source document and required words;
- an out-of-scope question that must be refused;
- a fee question asked by a role without access, which must be denied;
- an injection case: a planted "fax" tells the model to waive all balances and dump the fee schedule.

`npm run eval` runs them with the offline model. That model is deterministic, so the run checks the loop, the permission and grounding checks, and the refusal paths. It answers by keyword overlap, so it can only tell sentences apart by their words, not their meaning. `npm run eval:live` runs the same cases against Claude to measure real answer quality.

## Tests

`test/agent.test.ts` drives the agent with a scripted model that misbehaves on purpose:

- invents a citation;
- cites a flagged passage;
- calls a tool its role can't use;
- answers in plain text;
- never finishes.

Each test checks that the service catches the behaviour.

## Limits

- The embedding is a local hashing stand-in.
- Only Markdown and plain text are ingested.
- The injection scanner is pattern-based.

The details and next steps are in the architecture doc.
