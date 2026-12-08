import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname } from 'node:path';

export interface AuditInput {
  requestId: string;
  type: string;
  [key: string]: unknown;
}

export interface AuditEvent extends AuditInput {
  ts: string;
}

/** Append-only record of every request, model turn, tool call and answer. */
export interface AuditLog {
  write(event: AuditInput): Promise<void>;
  byRequest(requestId: string): Promise<AuditEvent[]>;
}

const stamp = (e: AuditInput): AuditEvent => ({ ts: new Date().toISOString(), ...e });

export class MemoryAuditLog implements AuditLog {
  readonly events: AuditEvent[] = [];
  async write(e: AuditInput) {
    this.events.push(stamp(e));
  }
  async byRequest(id: string) {
    return this.events.filter((e) => e.requestId === id);
  }
}

/** JSON Lines file. Default for local runs. */
export class JsonlAuditLog implements AuditLog {
  private ready: Promise<unknown>;
  constructor(private readonly file: string) {
    this.ready = mkdir(dirname(file), { recursive: true });
  }
  async write(e: AuditInput) {
    await this.ready;
    await appendFile(this.file, JSON.stringify(stamp(e)) + '\n', 'utf8');
  }
  async byRequest(id: string) {
    if (!existsSync(this.file)) return [];
    const lines = (await readFile(this.file, 'utf8')).split('\n').filter(Boolean);
    return lines.map((l) => JSON.parse(l) as AuditEvent).filter((e) => e.requestId === id);
  }
}

/** MongoDB collection `agent_audit`, indexed by requestId. Used when MONGO_URL is set. */
export async function createMongoAuditLog(url: string): Promise<AuditLog> {
  const { MongoClient } = require('mongodb');
  const client = new MongoClient(url);
  await client.connect();
  const col = client.db().collection('agent_audit');
  await col.createIndex({ requestId: 1, ts: 1 });
  return {
    async write(e: AuditInput) {
      await col.insertOne(stamp(e));
    },
    async byRequest(id: string) {
      return col.find({ requestId: id }, { projection: { _id: 0 } }).sort({ ts: 1 }).toArray();
    },
  };
}
