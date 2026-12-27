import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Akar folder apps/server (tidak bergantung pada cwd saat server dijalankan). */
export const SERVER_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
export const REPO_ROOT = path.resolve(SERVER_ROOT, '..', '..');

export interface GoogleIdentity {
  sub: string;
  email: string;
  name: string;
}

export interface ServerConfig {
  port: number;
  host: string;
  databaseDriver: 'sqlite' | 'postgres';
  databaseUrl: string | null;
  dbPath: string;
  uploadDir: string;
  r2AccessKeyId: string | null;
  r2SecretAccessKey: string | null;
  r2Bucket: string;
  r2Endpoint: string;
  /** Folder hasil build web (PWA). Null = tidak menyajikan web statis. */
  webDistDir: string | null;
  /** Folder hasil build aplikasi admin terpisah (`/admin`). Null = tidak menyajikan. */
  adminDistDir: string | null;
  /** Path file seed item; dipakai saat seed awal & CLI impor seed. */
  seedFile: string;
  /** Folder data game pendukung (monster, map, detail, referensi). */
  gameDataDir: string;
  googleClientId: string | null;
  /** Email Google satu-satunya admin. */
  adminEmail: string | null;
  /** Mode uji: mengaktifkan `/api/auth/test-login` tanpa Google sungguhan. */
  testAuth: boolean;
  sessionTtlMs: number;
  adminSessionTtlMs: number;
  cookieSecure: boolean;
  proofMaxBytes: number;
  now: () => number;
  /** Verifikasi token Google; dapat diganti di pengujian. */
  verifyGoogleToken?: (credential: string, config: ServerConfig) => Promise<GoogleIdentity | null>;
}

function intFromEnv(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function resolveConfiguredPath(value: string): string {
  return path.isAbsolute(value) ? path.normalize(value) : path.resolve(REPO_ROOT, value);
}

export type ConfigOverrides = Partial<ServerConfig>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env, overrides: ConfigOverrides = {}): ServerConfig {
  const databaseDriver = env.DATABASE_DRIVER?.trim().toLowerCase() || 'sqlite';
  if (databaseDriver !== 'sqlite' && databaseDriver !== 'postgres') {
    throw new Error('DATABASE_DRIVER must be either "sqlite" or "postgres".');
  }
  if (env.VERCEL_ENV && databaseDriver !== 'postgres') {
    throw new Error('Vercel deployments require DATABASE_DRIVER=postgres; SQLite storage is not persistent.');
  }
  const useProductionDatabase = env.VERCEL_ENV === 'production';
  const databaseUrl =
    databaseDriver === 'postgres'
      ? (useProductionDatabase ? env.DATABASE_URL : env.DATABASE_URL_DEVELOPMENT)?.trim() || null
      : null;
  if (databaseDriver === 'postgres' && !databaseUrl) {
    throw new Error(
      useProductionDatabase
        ? 'DATABASE_URL is required when DATABASE_DRIVER=postgres in production.'
        : 'DATABASE_URL_DEVELOPMENT is required when DATABASE_DRIVER=postgres outside production.',
    );
  }
  const dataDir = env.DATA_DIR ? resolveConfiguredPath(env.DATA_DIR) : path.join(SERVER_ROOT, 'data');
  const defaultWebDist = path.join(REPO_ROOT, 'apps', 'web', 'dist');
  const defaultAdminDist = path.join(REPO_ROOT, 'apps', 'admin', 'dist');
  const serveWeb = env.SERVE_WEB === 'true' || (!env.SERVE_WEB && !env.VERCEL_ENV);
  const webDistDir =
    env.WEB_DIST_DIR !== undefined
      ? env.WEB_DIST_DIR.trim() === ''
        ? null
        : resolveConfiguredPath(env.WEB_DIST_DIR)
      : serveWeb
        ? defaultWebDist
        : null;
  const adminDistDir =
    env.ADMIN_DIST_DIR !== undefined
      ? env.ADMIN_DIST_DIR.trim() === ''
        ? null
        : resolveConfiguredPath(env.ADMIN_DIST_DIR)
      : serveWeb
        ? defaultAdminDist
        : null;

  const base: ServerConfig = {
    port: intFromEnv(env.PORT, 8787),
    host: env.HOST?.trim() || '127.0.0.1',
    databaseDriver,
    databaseUrl,
    dbPath: env.DB_PATH ? resolveConfiguredPath(env.DB_PATH) : path.join(dataDir, 'toram-tracker.sqlite'),
    uploadDir: env.UPLOAD_DIR ? resolveConfiguredPath(env.UPLOAD_DIR) : path.join(dataDir, 'uploads'),
    r2AccessKeyId: env.R2_ACCESS_KEY_ID?.trim() || null,
    r2SecretAccessKey: env.R2_SECRET_ACCESS_KEY?.trim() || null,
    r2Bucket: env.R2_BUCKET?.trim() || 'toramtracker',
    r2Endpoint:
      env.R2_ENDPOINT?.trim() ||
      'https://cc76ad249488983343f44c5839b21385.r2.cloudflarestorage.com',
    webDistDir,
    adminDistDir,
    seedFile: env.SEED_FILE ? resolveConfiguredPath(env.SEED_FILE) : path.join(REPO_ROOT, 'doc', 'toram-items.json'),
    gameDataDir: env.GAME_DATA_DIR ? resolveConfiguredPath(env.GAME_DATA_DIR) : path.join(REPO_ROOT, 'doc'),
    googleClientId: env.GOOGLE_CLIENT_ID?.trim() || null,
    adminEmail: env.ADMIN_EMAIL?.trim().toLowerCase() || null,
    testAuth: env.AUTH_TEST_MODE === 'true',
    sessionTtlMs: intFromEnv(env.SESSION_TTL_DAYS, 30) * 24 * 60 * 60 * 1000,
    adminSessionTtlMs: intFromEnv(env.ADMIN_SESSION_TTL_MINUTES, 120) * 60 * 1000,
    cookieSecure: env.COOKIE_SECURE === 'true',
    proofMaxBytes: intFromEnv(env.PROOF_MAX_BYTES, 2 * 1024 * 1024),
    now: () => Date.now(),
  };

  return { ...base, ...overrides };
}
