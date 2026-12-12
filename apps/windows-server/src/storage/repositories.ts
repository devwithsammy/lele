import type { TransferDirection, TransferStatus } from '@lele/shared';
import type { Db } from './db.js';

export interface DeviceRow {
  id: string;
  name: string;
  platform: string;
  ip: string;
  token_hash: string;
  approved_at: number;
  last_seen_at: number;
  expires_at: number;
}

export interface TransferRow {
  id: string;
  direction: TransferDirection;
  name: string;
  mime_type: string;
  size: number;
  chunk_size: number;
  chunk_count: number;
  status: TransferStatus;
  device_id: string;
  device_name: string;
  fingerprint: string | null;
  partial_path: string | null;
  saved_path: string | null;
  sha256: string | null;
  error: string | null;
  bytes_transferred: number;
  created_at: number;
  started_at: number | null;
  completed_at: number | null;
  updated_at: number;
}

export class DeviceRepository {
  constructor(private readonly db: Db) {}

  insert(row: DeviceRow): void {
    this.db
      .prepare(
        `INSERT INTO devices (id, name, platform, ip, token_hash, approved_at, last_seen_at, expires_at)
         VALUES (:id, :name, :platform, :ip, :token_hash, :approved_at, :last_seen_at, :expires_at)`,
      )
      .run({ ...row });
  }

  byTokenHash(hash: string): DeviceRow | undefined {
    return this.db.prepare('SELECT * FROM devices WHERE token_hash = ?').get(hash) as DeviceRow | undefined;
  }

  byId(id: string): DeviceRow | undefined {
    return this.db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as DeviceRow | undefined;
  }

  list(): DeviceRow[] {
    return this.db.prepare('SELECT * FROM devices ORDER BY last_seen_at DESC').all() as unknown as DeviceRow[];
  }

  touch(id: string, ip: string, lastSeenAt: number, expiresAt: number): void {
    this.db
      .prepare('UPDATE devices SET ip = ?, last_seen_at = ?, expires_at = ? WHERE id = ?')
      .run(ip, lastSeenAt, expiresAt, id);
  }

  delete(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM devices WHERE id = ?').run(id).changes) > 0;
  }

  expired(now: number): DeviceRow[] {
    return this.db.prepare('SELECT * FROM devices WHERE expires_at <= ?').all(now) as unknown as DeviceRow[];
  }
}

export class TransferRepository {
  constructor(private readonly db: Db) {}

  insert(row: TransferRow): void {
    this.db
      .prepare(
        `INSERT INTO transfers (id, direction, name, mime_type, size, chunk_size, chunk_count, status, device_id,
           device_name, fingerprint, partial_path, saved_path, sha256, error, bytes_transferred, created_at,
           started_at, completed_at, updated_at)
         VALUES (:id, :direction, :name, :mime_type, :size, :chunk_size, :chunk_count, :status, :device_id,
           :device_name, :fingerprint, :partial_path, :saved_path, :sha256, :error, :bytes_transferred, :created_at,
           :started_at, :completed_at, :updated_at)`,
      )
      .run({ ...row });
  }

  get(id: string): TransferRow | undefined {
    return this.db.prepare('SELECT * FROM transfers WHERE id = ?').get(id) as TransferRow | undefined;
  }

  update(id: string, patch: Partial<Omit<TransferRow, 'id'>>): void {
    const keys = Object.keys(patch) as (keyof typeof patch)[];
    if (keys.length === 0) return;
    const sets = keys.map((k) => `${k} = :${k}`).join(', ');
    const params: Record<string, string | number | null> = { id };
    for (const k of keys) params[k] = (patch[k] ?? null) as string | number | null;
    this.db.prepare(`UPDATE transfers SET ${sets} WHERE id = :id`).run(params);
  }

  list(opts: { limit: number; deviceId?: string; direction?: TransferDirection }): TransferRow[] {
    const where: string[] = [];
    const params: Record<string, string | number> = { limit: opts.limit };
    if (opts.deviceId) {
      where.push('device_id = :deviceId');
      params.deviceId = opts.deviceId;
    }
    if (opts.direction) {
      where.push('direction = :direction');
      params.direction = opts.direction;
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    return this.db
      .prepare(`SELECT * FROM transfers ${clause} ORDER BY created_at DESC LIMIT :limit`)
      .all(params) as unknown as TransferRow[];
  }

  findResumable(fingerprint: string): TransferRow | undefined {
    return this.db
      .prepare(
        `SELECT * FROM transfers WHERE fingerprint = ? AND status IN ('pending', 'uploading', 'failed')
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(fingerprint) as TransferRow | undefined;
  }

  byStatus(statuses: TransferStatus[]): TransferRow[] {
    const placeholders = statuses.map(() => '?').join(', ');
    return this.db
      .prepare(`SELECT * FROM transfers WHERE status IN (${placeholders})`)
      .all(...statuses) as unknown as TransferRow[];
  }

  allPartialPaths(): Set<string> {
    const rows = this.db
      .prepare('SELECT partial_path FROM transfers WHERE partial_path IS NOT NULL')
      .all() as { partial_path: string }[];
    return new Set(rows.map((r) => r.partial_path));
  }

  chunks(id: string): { idx: number; sha256: string }[] {
    return this.db
      .prepare('SELECT idx, sha256 FROM transfer_chunks WHERE transfer_id = ? ORDER BY idx')
      .all(id) as { idx: number; sha256: string }[];
  }

  chunkCount(id: string): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM transfer_chunks WHERE transfer_id = ?').get(id) as { n: number }).n);
  }

  putChunk(id: string, idx: number, sha256: string): void {
    this.db
      .prepare(
        `INSERT INTO transfer_chunks (transfer_id, idx, sha256) VALUES (?, ?, ?)
         ON CONFLICT (transfer_id, idx) DO UPDATE SET sha256 = excluded.sha256`,
      )
      .run(id, idx, sha256);
  }

  deleteChunks(id: string, indices?: number[]): void {
    if (!indices) {
      this.db.prepare('DELETE FROM transfer_chunks WHERE transfer_id = ?').run(id);
      return;
    }
    const stmt = this.db.prepare('DELETE FROM transfer_chunks WHERE transfer_id = ? AND idx = ?');
    for (const i of indices) stmt.run(id, i);
  }
}

export class SettingsRepository {
  constructor(private readonly db: Db) {}

  all(): Record<string, unknown> {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
    const out: Record<string, unknown> = {};
    for (const r of rows) {
      try {
        out[r.key] = JSON.parse(r.value);
      } catch {
        // ignore corrupt values; defaults apply
      }
    }
    return out;
  }

  set(key: string, value: unknown): void {
    this.db
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value));
  }
}
