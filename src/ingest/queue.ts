export type JobHandler<T> = (data: T) => Promise<void>;

export interface JobQueue<T> {
  add(name: string, data: T): Promise<string>;
  /** Resolves when every queued job has finished (succeeded or failed for good). */
  onIdle(): Promise<void>;
  close(): Promise<void>;
}

export interface RetryOptions {
  attempts: number;
  backoffMs: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sequential in-process queue with exponential-backoff retries. Same contract as the BullMQ queue. */
export class InProcessQueue<T> implements JobQueue<T> {
  private chain: Promise<void> = Promise.resolve();
  private n = 0;

  constructor(
    private readonly handler: JobHandler<T>,
    private readonly opts: RetryOptions = { attempts: 3, backoffMs: 200 },
    private readonly onFailed?: (data: T, err: unknown) => void,
  ) {}

  async add(name: string, data: T): Promise<string> {
    const id = `${name}-${++this.n}`;
    this.chain = this.chain.then(() => this.run(data));
    return id;
  }

  private async run(data: T): Promise<void> {
    for (let attempt = 1; attempt <= this.opts.attempts; attempt++) {
      try {
        await this.handler(data);
        return;
      } catch (err) {
        if (attempt === this.opts.attempts) {
          this.onFailed?.(data, err);
          return;
        }
        await sleep(this.opts.backoffMs * 2 ** (attempt - 1));
      }
    }
  }

  onIdle(): Promise<void> {
    return this.chain;
  }

  async close(): Promise<void> {
    await this.chain;
  }
}

/** BullMQ queue + worker on Redis. Loaded only when REDIS_URL is set. */
export async function createBullQueue<T>(
  name: string,
  redisUrl: string,
  handler: JobHandler<T>,
  onFailed?: (data: T, err: unknown) => void,
): Promise<JobQueue<T>> {
  // Optional dependencies, required lazily.
  const { Queue, Worker } = require('bullmq');
  const IORedis = require('ioredis');
  // BullMQ workers need maxRetriesPerRequest: null on their connection.
  const connection = new IORedis(redisUrl, { maxRetriesPerRequest: null });
  const queue = new Queue(name, { connection });
  const worker = new Worker(name, async (job: { data: T }) => handler(job.data), { connection, concurrency: 4 });
  worker.on('failed', (job: { data: T; attemptsMade: number; opts: { attempts?: number } } | undefined, err: Error) => {
    if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) onFailed?.(job.data, err);
  });

  return {
    async add(jobName: string, data: T) {
      const job = await queue.add(jobName, data, {
        attempts: 3,
        backoff: { type: 'exponential', delay: 500 },
        removeOnComplete: true,
        removeOnFail: 100,
      });
      return String(job.id);
    },
    async onIdle() {
      for (;;) {
        const c = await queue.getJobCounts('waiting', 'active', 'delayed');
        if (!c.waiting && !c.active && !c.delayed) return;
        await sleep(100);
      }
    },
    async close() {
      await worker.close();
      await queue.close();
      await connection.quit();
    },
  };
}
