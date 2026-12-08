import type { Chunk } from '../ingest/chunker';
import { DIM, embed } from './text';
import { rrf, type SearchHit, type SearchStore } from './store';

/**
 * OpenSearch-backed store: a BM25 multi_match query and a k-NN vector query,
 * merged with reciprocal rank fusion in the service. Loaded only when
 * OPENSEARCH_URL is set (see docker-compose.yml).
 */
export async function createOpenSearchStore(node: string, index: string): Promise<SearchStore> {
  // Optional dependency: required lazily so offline runs don't need it.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Client } = require('@opensearch-project/opensearch');
  const client = new Client({ node });

  const exists = await client.indices.exists({ index });
  if (!exists.body) {
    await client.indices.create({
      index,
      body: {
        settings: { index: { knn: true } },
        mappings: {
          properties: {
            docId: { type: 'keyword' },
            title: { type: 'text' },
            heading: { type: 'text' },
            text: { type: 'text' },
            vec: { type: 'knn_vector', dimension: DIM },
          },
        },
      },
    });
  }

  return {
    async upsert(chunks: Chunk[]) {
      if (!chunks.length) return;
      const body = chunks.flatMap((c) => [
        { index: { _index: index, _id: c.id } },
        { ...c, vec: embed(`${c.heading} ${c.text}`) },
      ]);
      const res = await client.bulk({ body, refresh: true });
      if (res.body.errors) throw new Error('OpenSearch bulk insert reported errors');
    },

    async count() {
      const res = await client.count({ index });
      return res.body.count as number;
    },

    async search(query: string, k: number): Promise<SearchHit[]> {
      const size = Math.max(k * 3, 10);
      const [lex, vec] = await Promise.all([
        client.search({
          index,
          body: { size, query: { multi_match: { query, fields: ['heading^2', 'text', 'title'] } } },
        }),
        client.search({
          index,
          body: { size, query: { knn: { vec: { vector: embed(query), k: size } } } },
        }),
      ]);
      const byId = new Map<string, { chunk: Chunk; lexical: number; semantic: number }>();
      const take = (hits: any[], field: 'lexical' | 'semantic') => {
        for (const h of hits) {
          const { vec: _v, ...chunk } = h._source;
          const e = byId.get(h._id) ?? { chunk: chunk as Chunk, lexical: 0, semantic: 0 };
          e[field] = h._score;
          byId.set(h._id, e);
        }
      };
      take(lex.body.hits.hits, 'lexical');
      take(vec.body.hits.hits, 'semantic');
      const all = [...byId.values()];
      const fused = rrf(
        all.map((e) => e.lexical),
        all.map((e) => e.semantic),
      );
      return all
        .map((e, i) => ({ ...e, score: fused[i] }))
        .sort((a, b) => b.score - a.score)
        .slice(0, k);
    },
  };
}
