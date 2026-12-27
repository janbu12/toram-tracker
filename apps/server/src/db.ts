import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { DatabaseSync, backup } from 'node:sqlite';
import type { SQLInputValue } from 'node:sqlite';
import { Pool, types } from 'pg';
import type { PoolClient, QueryResultRow } from 'pg';
import { POSTGRES_SCHEMA } from './postgres-schema.js';

export type DbValue = string | number | bigint | null | Uint8Array;
export interface DbRunResult {
  changes: number;
  lastInsertRowid: number | bigint;
}

export interface DbStatement {
  get<T extends QueryResultRow = QueryResultRow>(...params: DbValue[]): Promise<T | undefined>;
  all<T extends QueryResultRow = QueryResultRow>(...params: DbValue[]): Promise<T[]>;
  run(...params: DbValue[]): Promise<DbRunResult>;
}

export interface Db {
  prepare(sql: string): DbStatement;
  exec(sql: string): Promise<void>;
  transaction<T>(fn: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY,
  nexus_id INTEGER,
  name TEXT NOT NULL,
  name_id TEXT,
  type TEXT NOT NULL,
  process_material TEXT,
  process_point REAL,
  sell_price REAL,
  stack_size INTEGER,
  sources TEXT NOT NULL DEFAULT '[]',
  origin TEXT NOT NULL CHECK (origin IN ('seed', 'community', 'admin')),
  submission_id TEXT,
  edited_by_admin INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_version ON items (version);
CREATE INDEX IF NOT EXISTS idx_items_origin ON items (origin);

CREATE TABLE IF NOT EXISTS item_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL,
  changed_at TEXT NOT NULL,
  changed_by TEXT,
  source TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT
);
CREATE INDEX IF NOT EXISTS idx_item_history_item ON item_history (item_id, changed_at);

CREATE TABLE IF NOT EXISTS item_submissions (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('baru', 'perubahan')),
  item_id INTEGER,
  base_item_version INTEGER,
  item_name_snapshot TEXT,
  base_snapshot TEXT,
  proposed TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  proof_url TEXT,
  proof_image_path TEXT,
  proposer_name TEXT NOT NULL DEFAULT '',
  proposer_email TEXT,
  status TEXT NOT NULL CHECK (status IN ('menunggu', 'disetujui', 'ditolak', 'dibatalkan')),
  rejection_reason TEXT,
  reviewed_at TEXT,
  reviewed_by TEXT,
  resulting_item_id INTEGER
);
CREATE INDEX IF NOT EXISTS idx_submissions_status ON item_submissions (status, created_at);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  google_sub TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('pemain', 'admin')),
  status TEXT NOT NULL CHECK (status IN ('aktif', 'diblokir')),
  created_at TEXT NOT NULL,
  last_active_at TEXT,
  last_seen_at TEXT,
  device_type TEXT
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  csrf_token TEXT NOT NULL,
  device TEXT NOT NULL DEFAULT '',
  device_type TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);

CREATE TABLE IF NOT EXISTS user_accounts (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE TABLE IF NOT EXISTS user_customers (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE TABLE IF NOT EXISTS user_orders (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE TABLE IF NOT EXISTS user_allocations (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE TABLE IF NOT EXISTS user_ledger (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE TABLE IF NOT EXISTS user_stock_targets (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE TABLE IF NOT EXISTS user_settings (
  user_id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS user_sync_mutations (
  user_id TEXT NOT NULL,
  mutation_id TEXT NOT NULL,
  processed_at TEXT NOT NULL,
  PRIMARY KEY (user_id, mutation_id)
);

CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  message TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  expires_at TEXT
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor_email TEXT,
  action TEXT NOT NULL,
  object_type TEXT NOT NULL,
  object_id TEXT,
  old_value TEXT,
  new_value TEXT,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log (at);

CREATE TABLE IF NOT EXISTS game_monsters (
  id INTEGER PRIMARY KEY,
  name_en TEXT,
  name_id TEXT
);
CREATE TABLE IF NOT EXISTS game_maps (
  id INTEGER PRIMARY KEY,
  name_en TEXT,
  name_id TEXT
);
CREATE TABLE IF NOT EXISTS game_item_details (
  nexus_id INTEGER PRIMARY KEY,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS game_reference (
  key TEXT PRIMARY KEY,
  data TEXT NOT NULL
);
`;

interface LegacySubmissionRow {
  id: string;
  created_at: string;
  updated_at: string;
  name: string;
  type: string;
  stack_size: number | null;
  sources: string;
  proof_url: string | null;
  proof_image_path: string | null;
  proposer_name: string;
  status: string;
  rejection_reason: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  item_id: number | null;
}

class SqliteDb implements Db {
  constructor(private readonly database: DatabaseSync) {}

  prepare(sql: string): DbStatement {
    const statement = this.database.prepare(sql);
    return {
      get: async <T extends QueryResultRow = QueryResultRow>(...params: DbValue[]) =>
        statement.get(...(params as SQLInputValue[])) as T | undefined,
      all: async <T extends QueryResultRow = QueryResultRow>(...params: DbValue[]) =>
        statement.all(...(params as SQLInputValue[])) as T[],
      run: async (...params: DbValue[]) => {
        const result = statement.run(...(params as SQLInputValue[]));
        return { changes: Number(result.changes), lastInsertRowid: result.lastInsertRowid };
      },
    };
  }

  async exec(sql: string): Promise<void> {
    this.database.exec(sql);
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    this.database.exec('BEGIN IMMEDIATE');
    try {
      const result = await fn();
      this.database.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        this.database.exec('ROLLBACK');
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], 'Database transaction failed and rollback could not complete.');
      }
      throw error;
    }
  }

  async close(): Promise<void> {
    this.database.close();
  }
}

function parameterize(sql: string): string {
  let output = '';
  let parameterIndex = 0;
  let quote: "'" | '"' | null = null;
  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index]!;
    if (quote) {
      output += char;
      if (char === quote) {
        if (sql[index + 1] === quote) {
          output += sql[index + 1]!;
          index += 1;
        } else {
          quote = null;
        }
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      output += char;
      continue;
    }
    if (char === '?') {
      parameterIndex += 1;
      output += `$${parameterIndex}`;
      continue;
    }
    output += char;
  }
  return output;
}

types.setTypeParser(20, (value) => Number(value));

class PostgresDb implements Db {
  private readonly pool: Pool;
  private readonly transactionClient = new AsyncLocalStorage<PoolClient>();
  private initialized: Promise<void> | null = null;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString, max: 5, idleTimeoutMillis: 10_000 });
  }

  private async ensureInitialized(): Promise<void> {
    this.initialized ??= this.pool.query(POSTGRES_SCHEMA).then(() => undefined);
    await this.initialized;
  }

  private async query(sql: string, params: DbValue[] = []) {
    await this.ensureInitialized();
    const client = this.transactionClient.getStore() ?? this.pool;
    return client.query(parameterize(sql), params);
  }

  prepare(sql: string): DbStatement {
    return {
      get: async <T extends QueryResultRow = QueryResultRow>(...params: DbValue[]) => {
        const result = await this.query(sql, params);
        return result.rows[0] as T | undefined;
      },
      all: async <T extends QueryResultRow = QueryResultRow>(...params: DbValue[]) => {
        const result = await this.query(sql, params);
        return result.rows as T[];
      },
      run: async (...params: DbValue[]) => {
        const result = await this.query(sql, params);
        return { changes: result.rowCount ?? 0, lastInsertRowid: 0 };
      },
    };
  }

  async exec(sql: string): Promise<void> {
    await this.query(sql);
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    await this.ensureInitialized();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await this.transactionClient.run(client, fn);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], 'Database transaction failed and rollback could not complete.');
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

function tableColumns(db: DatabaseSync, table: string): string[] {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as unknown as Array<{ name: string }>;
  return rows.map((r) => r.name);
}

function migrate(db: DatabaseSync): void {
  // 1. Kolom baru pada tabel items untuk database versi lama.
  const itemCols = tableColumns(db, 'items');
  if (!itemCols.includes('nexus_id')) db.exec('ALTER TABLE items ADD COLUMN nexus_id INTEGER');
  if (!itemCols.includes('name_id')) db.exec('ALTER TABLE items ADD COLUMN name_id TEXT');
  if (!itemCols.includes('active')) db.exec('ALTER TABLE items ADD COLUMN active INTEGER NOT NULL DEFAULT 1');
  // Database lama membatasi origin ke ('seed','community'); perluas ke 'admin'.
  const itemsSql = (
    db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'items'").get() as
      | { sql: string }
      | undefined
  )?.sql ?? '';
  if (itemsSql && !itemsSql.includes("'admin'")) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN');
    try {
      db.exec(`
        CREATE TABLE items_new (
          id INTEGER PRIMARY KEY,
          nexus_id INTEGER,
          name TEXT NOT NULL,
          name_id TEXT,
          type TEXT NOT NULL,
          process_material TEXT,
          process_point REAL,
          sell_price REAL,
          stack_size INTEGER,
          sources TEXT NOT NULL DEFAULT '[]',
          origin TEXT NOT NULL CHECK (origin IN ('seed', 'community', 'admin')),
          submission_id TEXT,
          edited_by_admin INTEGER NOT NULL DEFAULT 0,
          active INTEGER NOT NULL DEFAULT 1,
          version INTEGER NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        INSERT INTO items_new (id, nexus_id, name, name_id, type, process_material, process_point, sell_price, stack_size, sources, origin, submission_id, edited_by_admin, active, version, created_at, updated_at)
          SELECT id, nexus_id, name, name_id, type, process_material, process_point, sell_price, stack_size, sources, origin, submission_id, edited_by_admin, active, version, created_at, updated_at FROM items;
        DROP TABLE items;
        ALTER TABLE items_new RENAME TO items;
        CREATE INDEX IF NOT EXISTS idx_items_version ON items (version);
        CREATE INDEX IF NOT EXISTS idx_items_origin ON items (origin);
      `);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // 2. Migrasi tabel item_submissions versi lama (v0.2) ke bentuk baru.
  const subCols = tableColumns(db, 'item_submissions');
  if (subCols.length > 0 && !subCols.includes('user_id')) {
    const legacy = db.prepare('SELECT * FROM item_submissions').all() as unknown as LegacySubmissionRow[];
    db.exec('DROP TABLE item_submissions');
    db.exec(`
      CREATE TABLE item_submissions (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('baru', 'perubahan')),
        item_id INTEGER,
        base_item_version INTEGER,
        item_name_snapshot TEXT,
        base_snapshot TEXT,
        proposed TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        proof_url TEXT,
        proof_image_path TEXT,
        proposer_name TEXT NOT NULL DEFAULT '',
        proposer_email TEXT,
        status TEXT NOT NULL CHECK (status IN ('menunggu', 'disetujui', 'ditolak', 'dibatalkan')),
        rejection_reason TEXT,
        reviewed_at TEXT,
        reviewed_by TEXT,
        resulting_item_id INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_submissions_status ON item_submissions (status, created_at);
      CREATE INDEX IF NOT EXISTS idx_submissions_user ON item_submissions (user_id, created_at);
    `);
    const insert = db.prepare(
      `INSERT INTO item_submissions
        (id, user_id, created_at, updated_at, kind, item_id, base_item_version, item_name_snapshot, base_snapshot, proposed, note, proof_url, proof_image_path, proposer_name, proposer_email, status, rejection_reason, reviewed_at, reviewed_by, resulting_item_id)
       VALUES (?, NULL, ?, ?, 'baru', NULL, NULL, ?, NULL, ?, '', ?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
    );
    for (const row of legacy) {
      let sources: unknown = [];
      try {
        sources = JSON.parse(row.sources);
      } catch {
        sources = [];
      }
      const proposed = JSON.stringify({
        name: row.name,
        nameId: null,
        type: row.type,
        stackSize: row.stack_size,
        processMaterial: null,
        processPoint: null,
        sellPrice: null,
        sources,
      });
      const status = ['menunggu', 'disetujui', 'ditolak'].includes(row.status) ? row.status : 'menunggu';
      insert.run(
        row.id,
        row.created_at,
        row.updated_at,
        row.name,
        proposed,
        row.proof_url,
        row.proof_image_path,
        row.proposer_name ?? '',
        status,
        row.rejection_reason,
        row.reviewed_at,
        row.reviewed_by,
        row.item_id,
      );
    }
  }

  // 3. Tabel login admin/captcha lama dihapus (login admin kini lewat Google).
  db.exec(`
    DROP TABLE IF EXISTS admin_users;
    DROP TABLE IF EXISTS admin_sessions;
    DROP TABLE IF EXISTS captchas;
    DROP TABLE IF EXISTS login_attempts;
  `);
}

/** Buka Neon Postgres bila URL tersedia; selain itu gunakan SQLite untuk tes/lokal. */
export function openDb(dbPath: string, databaseUrl: string | null = null): Db {
  if (databaseUrl) return new PostgresDb(databaseUrl);
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const database = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    database.exec('PRAGMA journal_mode = WAL;');
  }
  database.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  database.exec(SCHEMA);
  migrate(database);
  database.exec('CREATE INDEX IF NOT EXISTS idx_submissions_user ON item_submissions (user_id, created_at)');
  return new SqliteDb(database);
}

/** Open an existing SQLite file without running schema setup or migrations. */
export function openReadonlySqliteDb(dbPath: string): Db {
  if (!fs.existsSync(dbPath)) throw new Error(`SQLite source database does not exist: ${dbPath}`);
  return new SqliteDb(new DatabaseSync(dbPath, { readOnly: true }));
}

/** Create a consistent SQLite backup, including committed WAL data. */
export async function backupSqliteDb(sourcePath: string, backupPath: string): Promise<void> {
  if (!fs.existsSync(sourcePath)) throw new Error(`SQLite source database does not exist: ${sourcePath}`);
  if (path.resolve(sourcePath) === path.resolve(backupPath)) {
    throw new Error('SQLite backup path must differ from the source database path.');
  }
  if (fs.existsSync(backupPath)) throw new Error(`SQLite backup already exists: ${backupPath}`);
  const source = new DatabaseSync(sourcePath, { readOnly: true });
  try {
    await backup(source, backupPath);
  } finally {
    source.close();
  }
}

/** Jalankan fn dalam transaksi; semua query di dalamnya memakai koneksi yang sama. */
export function withTransaction<T>(db: Db, fn: () => T | Promise<T>): Promise<T> {
  return db.transaction(async () => await fn());
}

export async function getMeta(db: Db, key: string): Promise<string | null> {
  const row = await db.prepare('SELECT value FROM meta WHERE key = ?').get<{ value: string }>(key);
  return row ? row.value : null;
}

export async function setMeta(db: Db, key: string, value: string): Promise<void> {
  await db.prepare(
    'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value);
}

export async function getMetaInt(db: Db, key: string, fallback = 0): Promise<number> {
  const raw = await getMeta(db, key);
  if (raw === null) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : fallback;
}

export async function setMetaInt(db: Db, key: string, value: number): Promise<void> {
  await setMeta(db, key, String(value));
}
