import type { Chunk } from '../ingest/chunker';
import { cosine, embed, tokenize } from './text';

export interface SearchHit {
  chunk: Chunk;
  /** Reciprocal-rank-fusion score of the keyword and vector rankings. */
  score: number;
  lexical: number;
  semantic: number;
}

export interface SearchStore {
  upsert(chunks: Chunk[]): Promise<void>;
  search(query: string, k: number): Promise<SearchHit[]>;
  count(): Promise<number>;
}

/** Reciprocal rank fusion (k = 60), the usual way to merge BM25 and vector rankings. */
export function rrf(lexical: number[], semantic: number[]): number[] {
  const rank = (scores: number[]) => {
    const order = scores.map((s, i) => [s, i] as const).sort((a, b) => b[0] - a[0]);
    const r = new Array<number>(scores.length);
    order.forEach(([, i], pos) => (r[i] = pos));
    return r;
  };
  const rl = rank(lexical);
  const rs = rank(semantic);
  return lexical.map((l, i) => (l > 0 ? 1 / (60 + rl[i]) : 0) + (semantic[i] > 0 ? 1 / (60 + rs[i]) : 0));
}

interface Entry {
  chunk: Chunk;
  tokens: string[];
  tf: Map<string, number>;
  vec: number[];
}

/** BM25 + vector search in memory. Used for tests, CI and local demos. */
export class InMemoryHybridStore implements SearchStore {
  private entries = new Map<string, Entry>();

  async upsert(chunks: Chunk[]): Promise<void> {
    for (const c of chunks) {
      const body = `${c.heading} ${c.text}`;
      const tokens = tokenize(body);
      const tf = new Map<string, number>();
      for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
      this.entries.set(c.id, { chunk: c, tokens, tf, vec: embed(body) });
    }
  }

  async count(): Promise<number> {
    return this.entries.size;
  }

  async search(query: string, k: number): Promise<SearchHit[]> {
    const docs = [...this.entries.values()];
    if (!docs.length) return [];
    const q = [...new Set(tokenize(query))];
    const qv = embed(query);
    const n = docs.length;
    const avgdl = docs.reduce((a, d) => a + d.tokens.length, 0) / n;
    const df = new Map<string, number>();
    for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);

    const k1 = 1.2;
    const b = 0.75;
    const lexical = docs.map((d) => {
      let s = 0;
      for (const t of q) {
        const f = d.tf.get(t) ?? 0;
        if (!f) continue;
        const dft = df.get(t) ?? 0;
        const idf = Math.log(1 + (n - dft + 0.5) / (dft + 0.5));
        s += (idf * f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.tokens.length) / avgdl));
      }
      return s;
    });
    const semantic = docs.map((d) => cosine(qv, d.vec));
    const fused = rrf(lexical, semantic);

    return docs
      .map((d, i) => ({ chunk: d.chunk, score: fused[i], lexical: lexical[i], semantic: semantic[i] }))
      .filter((h) => h.score > 0)
      .sort((x, y) => y.score - x.score)
      .slice(0, k);
  }
}
