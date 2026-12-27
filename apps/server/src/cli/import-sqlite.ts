import fs from 'node:fs/promises';
import path from 'node:path';
import { loadConfig } from '../config.js';
import { backupSqliteDb, openDb, openReadonlySqliteDb } from '../db.js';
import type { Db, DbValue } from '../db.js';

const TABLES = [
  'meta',
  'items',
  'item_history',
  'item_submissions',
  'users',
  'sessions',
  'user_accounts',
  'user_customers',
  'user_orders',
  'user_allocations',
  'user_ledger',
  'user_stock_targets',
  'user_settings',
  'user_sync_mutations',
  'announcements',
  'audit_log',
  'game_monsters',
  'game_maps',
  'game_item_details',
  'game_reference',
] as const;

const BATCH_SIZE = 100;
const TARGET_MARKER_KEY = 'database_environment';

function optionValue(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index < 0 ? undefined : args[index + 1];
}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

async function tableCounts(db: Db): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of TABLES) {
    const row =
      table === 'meta'
        ? await db
            .prepare('SELECT COUNT(*) AS count FROM meta WHERE key <> ?')
            .get<{ count: number }>(TARGET_MARKER_KEY)
        : await db.prepare(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(table)}`).get<{ count: number }>();
    counts[table] = row?.count ?? 0;
  }
  return counts;
}

async function sourceRows(db: Db, table: string): Promise<Array<Record<string, DbValue>>> {
  if (table === 'meta') {
    return db
      .prepare('SELECT * FROM meta WHERE key <> ?')
      .all<Record<string, DbValue>>(TARGET_MARKER_KEY);
  }
  return db.prepare(`SELECT * FROM ${quoteIdentifier(table)}`).all<Record<string, DbValue>>();
}

async function destinationColumns(db: Db, table: string): Promise<Array<{ name: string; required: boolean }>> {
  return db
    .prepare(
      `SELECT column_name AS name, is_nullable, column_default
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = ?
       ORDER BY ordinal_position`,
    )
    .all<{ name: string; is_nullable: 'YES' | 'NO'; column_default: string | null }>(table)
    .then((rows) =>
      rows.map((row) => ({
        name: row.name,
        required: row.is_nullable === 'NO' && row.column_default === null,
      })),
    );
}

async function insertRows(db: Db, table: string, columns: string[], rows: Array<Record<string, DbValue>>): Promise<void> {
  if (rows.length === 0) return;
  for (let offset = 0; offset < rows.length; offset += BATCH_SIZE) {
    const chunk = rows.slice(offset, offset + BATCH_SIZE);
    const values = chunk.map(() => `(${columns.map(() => '?').join(', ')})`).join(', ');
    const params = chunk.flatMap((row) => columns.map((column) => row[column] ?? null));
    await db.prepare(`INSERT INTO ${quoteIdentifier(table)} (${columns.map(quoteIdentifier).join(', ')}) VALUES ${values}`).run(
      ...params,
    );
  }
}

async function resetSerial(db: Db, table: 'item_history' | 'audit_log'): Promise<void> {
  const row = await db
    .prepare(`SELECT MAX(id) AS max_id, COUNT(*) AS count FROM ${quoteIdentifier(table)}`)
    .get<{ max_id: number | null; count: number }>();
  if (row && row.count > 0 && row.max_id !== null) {
    await db.prepare("SELECT setval(pg_get_serial_sequence(?, 'id'), ?, true)").get(table, row.max_id);
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const config = loadConfig();
  if (config.databaseDriver !== 'postgres') {
    throw new Error('Set DATABASE_DRIVER=postgres and DATABASE_URL_DEVELOPMENT before running this import.');
  }
  if (process.env.VERCEL_ENV) {
    throw new Error('Run this migration locally, not from a Vercel deployment.');
  }
  if (args.includes('--apply') && optionValue(args, '--target') !== 'development') {
    throw new Error('Applying data requires the explicit flag --target development.');
  }

  const sourcePath = path.resolve(optionValue(args, '--source') ?? config.dbPath);
  let source = openReadonlySqliteDb(sourcePath);
  const target = openDb(config.dbPath, config.databaseUrl);
  try {
    const marker = await target
      .prepare('SELECT value FROM meta WHERE key = ?')
      .get<{ value: string }>(TARGET_MARKER_KEY);
    if (marker?.value !== 'development') {
      throw new Error(
        'The Neon target is not marked as development. Set meta.database_environment to "development" on the development branch first.',
      );
    }

    let sourceCounts = await tableCounts(source);
    const targetCounts = await tableCounts(target);
    console.log('Source SQLite row counts:');
    for (const table of TABLES) console.log(`  ${table}: ${sourceCounts[table]}`);
    console.log('Development Postgres row counts:');
    for (const table of TABLES) console.log(`  ${table}: ${targetCounts[table]}`);

    if (!args.includes('--apply')) {
      console.log('Dry run only. No database rows were changed. Add --apply --target development to proceed.');
      return;
    }
    if (Object.values(targetCounts).some((count) => count !== 0)) {
      throw new Error('The development database is not empty; refusing to merge or overwrite data.');
    }
    if (Object.values(sourceCounts).every((count) => count === 0)) {
      throw new Error('The SQLite source contains no rows to import.');
    }

    const backupPath = path.resolve(
      optionValue(args, '--backup') ??
        `${sourcePath}.before-neon-${new Date().toISOString().replaceAll(/[:.]/g, '-')}.bak`,
    );
    await fs.mkdir(path.dirname(backupPath), { recursive: true });
    await backupSqliteDb(sourcePath, backupPath);
    console.log(`SQLite backup created: ${backupPath}`);
    const backupSource = openReadonlySqliteDb(backupPath);
    try {
      await source.close();
    } catch (error) {
      await backupSource.close();
      throw error;
    }
    source = backupSource;
    const backupCounts = await tableCounts(source);
    if (JSON.stringify(backupCounts) !== JSON.stringify(sourceCounts)) {
      console.warn('SQLite changed during backup; importing the exact backup snapshot shown below instead.');
      sourceCounts = backupCounts;
      for (const table of TABLES) console.log(`  ${table}: ${sourceCounts[table]}`);
    }

    await target.transaction(async () => {
      const currentTargetCounts = await tableCounts(target);
      if (Object.values(currentTargetCounts).some((count) => count !== 0)) {
        throw new Error('The development database received data after the dry-run; refusing to import.');
      }

      for (const table of TABLES) {
        if (sourceCounts[table] === 0) continue;
        const rows = await sourceRows(source, table);
        const availableColumns = new Set(rows.length > 0 ? Object.keys(rows[0]!) : []);
        const targetInfo = await destinationColumns(target, table);
        if (targetInfo.length === 0) throw new Error(`Target table is missing: ${table}`);
        const columns = targetInfo.filter((column) => availableColumns.has(column.name)).map((column) => column.name);
        const missingRequired = targetInfo.filter((column) => column.required && !availableColumns.has(column.name));
        if (missingRequired.length > 0) {
          throw new Error(`SQLite table ${table} is missing required columns: ${missingRequired.map((c) => c.name).join(', ')}`);
        }
        await insertRows(target, table, columns, rows);
      }

      const importedCounts = await tableCounts(target);
      for (const table of TABLES) {
        if (importedCounts[table] !== sourceCounts[table]) {
          throw new Error(
            `Row-count mismatch for ${table}: source=${sourceCounts[table]}, target=${importedCounts[table]}.`,
          );
        }
      }
      await resetSerial(target, 'item_history');
      await resetSerial(target, 'audit_log');
    });

    console.log('SQLite data imported and row counts verified on the development database.');
  } finally {
    await source.close();
    await target.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
