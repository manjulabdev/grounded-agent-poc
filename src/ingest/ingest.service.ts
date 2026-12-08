import { readdir, readFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import type { AuditLog } from '../audit/audit';
import type { SearchStore } from '../search/store';
import { chunkMarkdown } from './chunker';
import { createBullQueue, InProcessQueue, type JobQueue } from './queue';

export interface IngestJob {
  docId: string;
  markdown: string;
}

/**
 * Documents go through a queue: the HTTP request returns at once, and a
 * worker chunks, embeds and indexes the document with retries. With REDIS_URL
 * set the queue is BullMQ, so workers can run as separate processes.
 */
export class IngestService {
  private queue!: JobQueue<IngestJob>;

  constructor(
    private readonly store: SearchStore,
    private readonly audit: AuditLog,
  ) {}

  async init(redisUrl?: string): Promise<void> {
    const handler = async (job: IngestJob) => {
      const chunks = chunkMarkdown(job.docId, job.markdown);
      await this.store.upsert(chunks);
      await this.audit.write({ requestId: `ingest:${job.docId}`, type: 'ingested', docId: job.docId, chunks: chunks.length });
    };
    const onFailed = (job: IngestJob, err: unknown) => {
      void this.audit.write({ requestId: `ingest:${job.docId}`, type: 'ingest_failed', error: String(err) });
    };
    this.queue = redisUrl
      ? await createBullQueue('ingest', redisUrl, handler, onFailed)
      : new InProcessQueue(handler, { attempts: 3, backoffMs: 200 }, onFailed);
  }

  enqueue(docId: string, markdown: string): Promise<string> {
    return this.queue.add('ingest', { docId, markdown });
  }

  /** Queues every .md and .txt file in a folder and waits until they are indexed. */
  async ingestDir(dir: string): Promise<number> {
    const files = (await readdir(dir)).filter((f) => ['.md', '.txt'].includes(extname(f).toLowerCase()));
    for (const f of files) {
      await this.enqueue(basename(f, extname(f)), await readFile(join(dir, f), 'utf8'));
    }
    await this.queue.onIdle();
    return files.length;
  }

  onIdle(): Promise<void> {
    return this.queue.onIdle();
  }

  close(): Promise<void> {
    return this.queue.close();
  }
}
