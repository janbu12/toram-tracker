import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT, loadConfig } from '../src/config.js';

describe('server configuration', () => {
  it('uses SQLite by default, even when a production DATABASE_URL exists locally', () => {
    const config = loadConfig({
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://production.invalid/neondb',
    });

    expect(config.databaseDriver).toBe('sqlite');
    expect(config.databaseUrl).toBeNull();
  });

  it('refuses SQLite on Vercel where function storage is ephemeral', () => {
    expect(() => loadConfig({ VERCEL_ENV: 'preview' })).toThrow(
      'Vercel deployments require DATABASE_DRIVER=postgres',
    );
  });

  it('does not make the API service serve static apps on Vercel by default', () => {
    const config = loadConfig({
      DATABASE_DRIVER: 'postgres',
      DATABASE_URL_DEVELOPMENT: 'postgresql://development.invalid/neondb',
      VERCEL_ENV: 'preview',
    });

    expect(config.webDistDir).toBeNull();
    expect(config.adminDistDir).toBeNull();
  });

  it('selects separate Neon URLs for development and production', () => {
    const development = loadConfig({
      DATABASE_DRIVER: 'postgres',
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://production.invalid/neondb',
      DATABASE_URL_DEVELOPMENT: 'postgresql://development.invalid/neondb',
    });
    const preview = loadConfig({
      DATABASE_DRIVER: 'postgres',
      VERCEL_ENV: 'preview',
      DATABASE_URL: 'postgresql://production.invalid/neondb',
      DATABASE_URL_DEVELOPMENT: 'postgresql://development.invalid/neondb',
    });
    const production = loadConfig({
      DATABASE_DRIVER: 'postgres',
      VERCEL_ENV: 'production',
      DATABASE_URL: 'postgresql://production.invalid/neondb',
      DATABASE_URL_DEVELOPMENT: 'postgresql://development.invalid/neondb',
    });

    expect(development.databaseUrl).toBe('postgresql://development.invalid/neondb');
    expect(preview.databaseUrl).toBe('postgresql://development.invalid/neondb');
    expect(production.databaseUrl).toBe('postgresql://production.invalid/neondb');
  });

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
