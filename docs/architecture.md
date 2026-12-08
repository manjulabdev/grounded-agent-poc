# Architecture

```mermaid
flowchart LR
  subgraph Ingest
    D[POST /documents] --> Q[(Queue<br/>BullMQ on Redis<br/>or in-process)]
    Q --> W[Worker: chunk by heading<br/>embed, index]
    W --> S[(Search store<br/>OpenSearch or in-memory<br/>BM25 + vector, RRF)]
  end

  subgraph Ask
    A[POST /ask<br/>question + role] --> L{Agent loop<br/>max 6 turns}
    L -- messages + tools --> M[Claude<br/>claude-opus-5-5]
    M -- tool_use --> P{Permission check<br/>by role}
    P -- allowed --> T[search_documents<br/>get_fee_schedule]
    P -- denied --> L
    T --> G[Injection scan<br/>flag passages]
    G -- tool_result --> L
    M -- submit_answer --> V{Grounding check<br/>quote must appear in a<br/>retrieved, unflagged passage}
    V -- verified --> R[Answer + citations]
    V -- not supported --> X[Refusal]
  end

  S --- T
  L -. every step .-> AU[(Audit log<br/>MongoDB or JSONL<br/>PII redacted)]
```

## Request flow

1. `POST /ask` arrives with a question and a staff role.
2. The agent sends the question to Claude with three tools: `search_documents`, `get_fee_schedule` and `submit_answer`. Each tool uses `strict: true`, so its arguments match the schema.
3. For each `tool_use` block, the service checks the role's permission in code, then runs the tool. The model can ask for any tool; it can't grant itself access.
4. Search results go through an injection scanner. Flagged passages are still returned, marked with `injection_warning`, so the model can tell the user. They can never count as evidence.
5. The model ends by calling `submit_answer` with the answer and its citations. A citation counts only if:
   - its quote appears word for word in a passage retrieved during this request, and
   - that passage wasn't flagged.

   An answer with no valid citation is turned into a refusal.
6. Every step is written to the audit log with personal data redacted: request, model turn (stop reason, token usage, latency), tool call or denial, and final answer. `GET /audit/:requestId` returns the full trail.

## Design choices

| Choice | Why |
|---|---|
| Own agent loop on the Messages API | The permission check, injection flags and audit entry run on every tool call. That control is the point of the PoC. |
| Final answer through a strict `submit_answer` tool | Structured output with citations that the service can check. |
| Grounding check in code, not in the prompt | The prompt asks for citations; the code verifies them. A made-up quote fails. |
| Hybrid search with reciprocal rank fusion | Keyword search finds exact terms and codes, vector search finds paraphrases. RRF merges them without tuning weights. |
| Queue for ingestion | Uploads return at once. Indexing retries with exponential backoff, and workers can scale separately. |
| Adapters chosen by environment variables | The same code runs fully in memory for tests and CI, or on OpenSearch, Redis and MongoDB. |
| Offline model | Tests and CI run the real loop without an API key. Answer quality is measured separately with `npm run eval:live`. |

## Known limits (next steps)

- The embedding is a local feature-hashing stand-in. Use a real embedding model in production.
- Ingestion accepts Markdown and plain text. PDF parsing and OCR would be the next step.
- The injection scanner is pattern-based. It is a first layer, not a complete defence. The grounding check and the code-level permission check are the main protections.
- The golden set has 12 questions. A real deployment needs a larger set built from real staff questions.
