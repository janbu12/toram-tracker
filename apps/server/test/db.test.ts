import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { backupSqliteDb, openDb, openReadonlySqliteDb } from '../src/db.js';
import { bumpCatalogVersion } from '../src/seed.js';
import { nextCommunityItemId } from '../src/services/catalog.js';

describe('SQLite migration helpers', () => {
  let tempDir: string | null = null;

  afterEach(async () => {
    if (tempDir) await fs.rm(tempDir, { recursive: true, force: true });
    tempDir = null;
  });

  it('backs up committed data and keeps the source read-only', async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'toram-db-test-'));
    const sourcePath = path.join(tempDir, 'source.sqlite');
    const backupPath = path.join(tempDir, 'backup.sqlite');
    const writable = new DatabaseSync(sourcePath);
    writable.exec('CREATE TABLE sample (value TEXT NOT NULL); INSERT INTO sample VALUES (\'saved\');');
    writable.close();

    await backupSqliteDb(sourcePath, backupPath);

    const source = openReadonlySqliteDb(sourcePath);
    const backup = openReadonlySqliteDb(backupPath);
    try {
      expect(await source.prepare('SELECT value FROM sample').get<{ value: string }>()).toEqual({ value: 'saved' });
      expect(await backup.prepare('SELECT value FROM sample').get<{ value: string }>()).toEqual({ value: 'saved' });
      await expect(source.prepare('DELETE FROM sample').run()).rejects.toThrow();
    } finally {
      await source.close();
      await backup.close();
    }
  });

  it('allocates distinct catalog IDs and versions for concurrent calls', async () => {
    const db = openDb(':memory:');
    try {
      const ids = await Promise.all(Array.from({ length: 10 }, () => nextCommunityItemId(db)));
      const versions = await Promise.all(Array.from({ length: 10 }, () => bumpCatalogVersion(db)));

      expect([...ids].sort((a, b) => a - b)).toEqual(Array.from({ length: 10 }, (_, index) => 3_000_001 + index));
      expect([...versions].sort((a, b) => a - b)).toEqual(Array.from({ length: 10 }, (_, index) => index + 1));
    } finally {
      await db.close();
    }
  });
});
