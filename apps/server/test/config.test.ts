import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT, loadConfig } from '../src/config.js';

describe('server configuration', () => {
  it('resolves relative env paths from the repository root', () => {
    const config = loadConfig({
      DATA_DIR: 'apps/server/data',
      DB_PATH: 'apps/server/data/custom.sqlite',
      UPLOAD_DIR: 'apps/server/data/uploads',
      SEED_FILE: 'doc/toram-items.json',
      GAME_DATA_DIR: 'doc',
      WEB_DIST_DIR: 'apps/web/dist',
      ADMIN_DIST_DIR: 'apps/admin/dist',
    });

    expect(config.dbPath).toBe(path.join(REPO_ROOT, 'apps', 'server', 'data', 'custom.sqlite'));
    expect(config.uploadDir).toBe(path.join(REPO_ROOT, 'apps', 'server', 'data', 'uploads'));
    expect(config.seedFile).toBe(path.join(REPO_ROOT, 'doc', 'toram-items.json'));
    expect(config.gameDataDir).toBe(path.join(REPO_ROOT, 'doc'));
    expect(config.webDistDir).toBe(path.join(REPO_ROOT, 'apps', 'web', 'dist'));
    expect(config.adminDistDir).toBe(path.join(REPO_ROOT, 'apps', 'admin', 'dist'));
  });

  it('uses DATA_DIR as the base when DB_PATH and UPLOAD_DIR are empty', () => {
    const config = loadConfig({ DATA_DIR: 'apps/server/data', DB_PATH: '', UPLOAD_DIR: '' });
    const dataDir = path.join(REPO_ROOT, 'apps', 'server', 'data');
    expect(config.dbPath).toBe(path.join(dataDir, 'toram-tracker.sqlite'));
    expect(config.uploadDir).toBe(path.join(dataDir, 'uploads'));
  });

  it('keeps absolute env paths unchanged', () => {
    const dbPath = path.join(REPO_ROOT, 'custom', 'toram.sqlite');
    const config = loadConfig({ DB_PATH: dbPath });
    expect(config.dbPath).toBe(dbPath);
  });
});
