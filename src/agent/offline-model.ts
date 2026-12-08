import type Anthropic from '@anthropic-ai/sdk';
import type { LlmClient, ModelMessage, ModelRequest } from './llm';
import type { SubmitAnswerInput } from './tools';
import { tokenize } from '../search/text';

/**
 * A deterministic stand-in for Claude, used by tests, CI and demos without an
 * API key. It drives the same agent loop with real tool calls:
 * search (or fee lookup) first, then an extractive answer built from the
 * single best-matching sentence, or a refusal when no sentence matches enough
 * of the question. It is a test double, not a quality benchmark: run
 * `npm run eval:live` to measure Claude itself.
 */

// Words too common in questions or in this corpus to count as evidence
// (already in the tokenizer's stemmed form, e.g. "goes" -> "goe").
const GENERIC = new Set(['policy', 'clinic', 'practice', 'patient', 'must', 'many', 'long', 'far', 'have', 'after',
  'before', 'get', 'used', 'goe', 'being', 'all', 'month', 'advance']);

interface Passage {
  chunk_id: string;
  text: string;
  injection_warning?: string[];
}

let counter = 0;
const id = (p: string) => `${p}_offline_${++counter}`;

function message(content: Anthropic.Beta.BetaContentBlock[], stop: 'tool_use' | 'end_turn'): ModelMessage {
  return {
    id: id('msg'),
    type: 'message',
    role: 'assistant',
    model: 'offline-extractive',
    content,
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: 0 },
  } as unknown as ModelMessage;
}

function toolUse(name: string, input: unknown): ModelMessage {
  return message([{ type: 'tool_use', id: id('toolu'), name, input } as Anthropic.Beta.BetaContentBlock], 'tool_use');
}

function submit(input: SubmitAnswerInput): ModelMessage {
  return toolUse('submit_answer', input);
}

function contentWords(text: string): string[] {
  return [...new Set(tokenize(text))].filter((t) => !GENERIC.has(t));
}

export class OfflineModel implements LlmClient {
  readonly name = 'offline-extractive';

  async create(req: ModelRequest): Promise<ModelMessage> {
    const first = req.messages[0];
    const question = typeof first.content === 'string' ? first.content : '';

    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const m of req.messages) {
      if (m.role !== 'user' || typeof m.content === 'string') continue;
      for (const b of m.content) if (b.type === 'tool_result') results.push(b);
    }

    if (!results.length) {
      const code = /\bDEMO-\d+\b/i.exec(question);
      if (code) return toolUse('get_fee_schedule', { service_code: code[0].toUpperCase() });
      return toolUse('search_documents', { query: question, top_k: 4 });
    }

    const last = results[results.length - 1];
    const text = typeof last.content === 'string' ? last.content : '';
    if (last.is_error) {
      return submit({
        answer: "Your role can't view fees, so I can't answer this question.",
        citations: [],
        refused: true,
        refusal_reason: text.startsWith('permission_denied') ? 'permission_denied' : 'tool_error',
      });
    }

    const payload = JSON.parse(text) as { fee?: { chunk_id: string; text: string }; passages?: Passage[] };
    if (payload.fee) {
      return submit({
        answer: payload.fee.text,
        citations: [{ chunk_id: payload.fee.chunk_id, quote: payload.fee.text }],
        refused: false,
        refusal_reason: '',
      });
    }

    const want = contentWords(question);
    const needed = Math.max(1, Math.ceil(want.length * 0.6));
    const allWords = [...new Set(tokenize(question))];
    let best: { chunk_id: string; sentence: string; hits: number; tie: number } | undefined;
    for (const p of payload.passages ?? []) {
      if (p.injection_warning?.length) continue; // flagged passages are never used as evidence
      for (const sentence of p.text.split(/(?<=[.!?])\s+/)) {
        const words = new Set(tokenize(sentence));
        const hits = want.filter((w) => words.has(w)).length;
        // Ties break on all question words, generic ones included.
        const tie = allWords.filter((w) => words.has(w)).length / 100;
        if (!best || hits + tie > best.hits + best.tie) best = { chunk_id: p.chunk_id, sentence: sentence.trim(), hits, tie };
      }
    }

    if (!best || best.hits < needed) {
      return submit({
        answer: "The practice's documents don't answer this question.",
        citations: [],
        refused: true,
        refusal_reason: 'not_in_documents',
      });
    }
    return submit({
      answer: best.sentence.replace(/^[-*]\s+/, ''),
      citations: [{ chunk_id: best.chunk_id, quote: best.sentence.replace(/^[-*]\s+/, '') }],
      refused: false,
      refusal_reason: '',
    });
  }
}
