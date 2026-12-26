import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { LightMyRequestResponse } from 'fastify';
import type { AuthSessionInfo, User } from '@toram/core';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { ConfigOverrides, ServerConfig } from '../src/config.js';

export const T0 = Date.UTC(2026, 11, 25, 3, 0, 0); // 25 Des 2026 10:00 WIB
export const ADMIN_EMAIL = 'admin@example.com';

/** PNG 1x1 transparan valid (magic bytes + IHDR + IDAT + IEND). */
export const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
export const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BASE64}`;

export interface TestContext {
  app: ReturnType<typeof buildApp>['app'];
  db: ReturnType<typeof buildApp>['db'];
  config: ServerConfig;
  uploadDir: string;
  setNow: (value: number) => void;
  advance: (ms: number) => void;
  close: () => Promise<void>;
}

export function createTestContext(overrides: ConfigOverrides = {}): TestContext {
  const uploadDir = overrides.uploadDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'toram-uploads-'));
  let clock = overrides.now ? overrides.now() : T0;
  const config = loadConfig(
    {},
    {
      dbPath: ':memory:',
      webDistDir: null,
      adminDistDir: null,
      uploadDir,
      adminEmail: ADMIN_EMAIL,
      googleClientId: 'test-google-client',
      testAuth: true,
      now: () => clock,
      ...overrides,
    },
  );
  if (overrides.now) clock = overrides.now();
  const built = buildApp(config, { logger: false });
  return {
    app: built.app,
    db: built.db,
    config,
    uploadDir,
    setNow: (value: number) => {
      clock = value;
    },
    advance: (ms: number) => {
      clock += ms;
    },
    close: async () => {
      await built.app.close();
      if (!overrides.uploadDir) fs.rmSync(uploadDir, { recursive: true, force: true });
    },
  };
}

export interface Session {
  cookie: string;
  csrf: string;
  user: User;
}

function extractCookie(response: LightMyRequestResponse): string {
  const setCookie = response.headers['set-cookie'];
  const raw = Array.isArray(setCookie) ? setCookie[0]! : String(setCookie ?? '');
  return raw.split(';')[0]!;
}

export function withSession(session: Session, headers: Record<string, string> = {}): Record<string, string> {
  return { cookie: session.cookie, 'x-csrf-token': session.csrf, ...headers };
}

export async function loginPlayer(
  ctx: TestContext,
  email: string,
  name = 'Pemain',
  deviceType?: string,
): Promise<Session> {
  const response = await ctx.app.inject({
    method: 'POST',
    url: '/api/auth/test-login',
    payload: { email, name, deviceType },
  });
  if (response.statusCode !== 200) throw new Error(`Login gagal: ${response.statusCode} ${response.body}`);
  const body = response.json<AuthSessionInfo>();
  return { cookie: extractCookie(response), csrf: body.csrfToken!, user: body.user! };
}

export async function loginAdmin(ctx: TestContext, email = ADMIN_EMAIL): Promise<Session> {
  const response = await ctx.app.inject({
    method: 'POST',
    url: '/api/admin/login',
    payload: { email },
  });
  if (response.statusCode !== 200) throw new Error(`Login admin gagal: ${response.statusCode} ${response.body}`);
  const body = response.json<AuthSessionInfo>();
  return { cookie: extractCookie(response), csrf: body.csrfToken!, user: body.user! };
}

export function baseSubmission(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: 'baru',
    name: 'Spina Kristal Uji',
    nameId: null,
    type: 'Material',
    stackSize: 99,
    processMaterial: null,
    processPoint: null,
    sellPrice: 10,
    sources: [{ monster: 'Boss Uji', level: 120, map: 'Reruntuhan Uji' }],
    note: '',
    ...overrides,
  };
}

export async function submitProposal(
  ctx: TestContext,
  session: Session | null,
  overrides: Record<string, unknown> = {},
): Promise<LightMyRequestResponse> {
  return ctx.app.inject({
    method: 'POST',
    url: '/api/submissions',
    headers: session ? withSession(session) : {},
    payload: baseSubmission(overrides),
  });
}
