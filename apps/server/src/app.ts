import fs from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import {
  APP_NAME,
  APP_VERSION,
  PRESENCE_WINDOW_MS,
  adminApproveSchema,
  adminItemCreateSchema,
  adminItemPatchSchema,
  adminRejectSchema,
  adminSubmissionPatchSchema,
  announcementInputSchema,
  gameSettingsPatchSchema,
  googleAuthSchema,
  heartbeatSchema,
  submissionCreateSchema,
  syncRequestSchema,
  testLoginSchema,
} from '@toram/core';
import type {
  AdminItemsResponse,
  AdminDashboard,
  AdminSubmissionsResponse,
  AuthConfigResponse,
  AuthSessionInfo,
  CatalogResponse,
  HeartbeatResponse,
  ItemImportPreview,
  ItemImportResult,
  SyncResponse,
  UserDataSnapshot,
} from '@toram/core';
import { openDb } from './db.js';
import type { Db } from './db.js';
import type { ServerConfig } from './config.js';
import { HttpError, errorBody, parseWith } from './errors.js';
import { countItems, getCatalogVersion, getGameDataCounts } from './seed.js';
import {
  SESSION_COOKIE,
  createSession,
  deleteSession,
  getSession,
  isAdminSessionExpired,
  safeTokenEquals,
  sessionInfo,
  upsertGoogleUser,
  verifyGoogleIdentity,
} from './services/auth.js';
import type { UserSession } from './services/auth.js';
import { createAdminItem, getCatalogSince, getItemHistory, listAdminItems, updateAdminItem } from './services/catalog.js';
import {
  approveSubmission,
  cancelSubmission,
  createSubmission,
  getSubmissionRow,
  getSubmissionStatus,
  listSubmissions,
  listUserSubmissions,
  patchSubmission,
  rejectSubmission,
} from './services/submissions.js';
import { resolveStoredProof } from './services/uploads.js';
import {
  applySync,
  getUserSnapshot,
} from './services/sync.js';
import {
  buildAdminBackup,
  commitImport,
  getDashboard,
  listUsers,
  previewImport,
  revokeUserSessions,
  setUserBlocked,
} from './services/admin.js';
import { addAudit, listAuditLogs } from './services/audit.js';
import {
  createAnnouncement,
  deleteAnnouncement,
  getGameSettings,
  listAllAnnouncements,
  listAnnouncements,
  patchAnnouncement,
  updateGameSettings,
} from './services/settings.js';

export interface BuildAppOptions {
  logger?: boolean;
}

export interface BuiltApp {
  app: FastifyInstance;
  db: Db;
  config: ServerConfig;
}

declare module 'fastify' {
  interface FastifyRequest {
    authSession: UserSession | null;
  }
}

function firstHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function parseOptionalNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function buildApp(config: ServerConfig, options: BuildAppOptions = {}): BuiltApp {
  const db = openDb(config.dbPath);
  const now = (): number => config.now();

  const app = Fastify({
    logger: options.logger ? { level: process.env.LOG_LEVEL ?? 'info' } : false,
    bodyLimit: 16 * 1024 * 1024,
    trustProxy: false,
  });

  app.decorateRequest('authSession', null);

  void app.register(cookie);

  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    return payload;
  });

  /* ---------------------------------------------------------------- */
  /* Sesi pengguna                                                     */
  /* ---------------------------------------------------------------- */

  app.addHook('onRequest', async (request, reply) => {
    const url = (request.url.split('?')[0] ?? '');
    if (!url.startsWith('/api/')) return;
    const token = request.cookies[SESSION_COOKIE];
    const session = getSession(db, token, now());
    request.authSession = session;
    if (session && session.user.status === 'diblokir') {
      return reply
        .status(403)
        .send(errorBody('ACCOUNT_BLOCKED', 'Akun kamu diblokir. Hubungi admin bila menurutmu ini keliru.'));
    }
    return undefined;
  });

  function requireUser(request: FastifyRequest): UserSession {
    const session = request.authSession;
    if (!session) throw new HttpError(401, 'UNAUTHORIZED', 'Silakan masuk dengan Google terlebih dahulu.');
    return session;
  }

  function requireCsrf(request: FastifyRequest, session: UserSession): void {
    const csrfHeader = firstHeader(request.headers['x-csrf-token']);
    if (!safeTokenEquals(csrfHeader, session.csrfToken)) {
      throw new HttpError(403, 'CSRF_INVALID', 'Token keamanan tidak valid. Muat ulang halaman lalu coba lagi.');
    }
  }

  function requireUserMutation(request: FastifyRequest): UserSession {
    const session = requireUser(request);
    requireCsrf(request, session);
    return session;
  }

  function requireAdmin(request: FastifyRequest): UserSession {
    const session = request.authSession;
    if (!session) throw new HttpError(401, 'UNAUTHORIZED', 'Sesi admin tidak valid. Silakan masuk kembali.');
    if (session.user.role !== 'admin') {
      throw new HttpError(403, 'FORBIDDEN', 'Halaman ini hanya untuk admin.');
    }
    if (isAdminSessionExpired(session, config, now()) || session.expiresAt <= now()) {
      deleteSession(db, request.cookies[SESSION_COOKIE]);
      request.authSession = null;
      throw new HttpError(401, 'ADMIN_SESSION_EXPIRED', 'Sesi admin sudah berakhir. Silakan masuk kembali.');
    }
    return session;
  }

  function requireAdminMutation(request: FastifyRequest): UserSession {
    const session = requireAdmin(request);
    requireCsrf(request, session);
    return session;
  }

  function setSessionCookie(reply: FastifyReply, token: string, ttlMs: number): void {
    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.cookieSecure,
      path: '/',
      maxAge: Math.floor(ttlMs / 1000),
    });
  }

  async function completeLogin(
    reply: FastifyReply,
    identity: { sub: string; email: string; name: string },
    mode: 'player' | 'admin',
    meta: { device?: string; deviceType?: string | null },
  ): Promise<AuthSessionInfo> {
    const current = now();
    const nowIso = new Date(current).toISOString();
    const user = upsertGoogleUser(db, identity, config.adminEmail, nowIso, { deviceType: meta.deviceType ?? null });
    if (mode === 'admin' && user.role !== 'admin') {
      throw new HttpError(403, 'FORBIDDEN', 'Akun Google ini bukan admin Toram Tracker.');
    }
    if (user.status === 'diblokir') {
      throw new HttpError(403, 'ACCOUNT_BLOCKED', 'Akun kamu diblokir. Hubungi admin bila menurutmu ini keliru.');
    }
    const ttl = mode === 'admin' ? config.adminSessionTtlMs : config.sessionTtlMs;
    const session = createSession(db, user.id, current, ttl, meta);
    addAudit(db, { actorEmail: user.email, action: 'auth.login', objectType: 'user', objectId: user.id, at: nowIso });
    setSessionCookie(reply, session.token, ttl);
    reply.header('Cache-Control', 'no-store');
    return sessionInfo({
      tokenHash: '',
      userId: user.id,
      csrfToken: session.csrfToken,
      device: meta.device ?? '',
      deviceType: meta.deviceType ?? null,
      createdAt: current,
      expiresAt: session.expiresAt,
      user,
    });
  }

  /* ---------------------------------------------------------------- */
  /* Error handler                                                     */
  /* ---------------------------------------------------------------- */

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) {
      return reply.status(error.statusCode).send(error.toBody());
    }
    const fastifyError = error as { statusCode?: number; code?: string; message?: string };
    if (fastifyError.statusCode && fastifyError.statusCode >= 400 && fastifyError.statusCode < 500) {
      if (fastifyError.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
        return reply
          .status(413)
          .send(errorBody('PAYLOAD_TOO_LARGE', 'Data yang dikirim terlalu besar. Perkecil berkas atau gambar bukti.'));
      }
      if (fastifyError.code === 'FST_ERR_CTP_INVALID_JSON_BODY' || fastifyError.code === 'FST_ERR_CTP_EMPTY_JSON_BODY') {
        return reply.status(400).send(errorBody('INVALID_JSON', 'Format data tidak valid.'));
      }
      return reply
        .status(fastifyError.statusCode)
        .send(errorBody(fastifyError.code ?? 'BAD_REQUEST', fastifyError.message ?? 'Permintaan tidak valid.'));
    }
    request.log.error({ err: error }, 'Unhandled error');
    return reply.status(500).send(errorBody('INTERNAL_ERROR', 'Terjadi kesalahan pada server.'));
  });

  /* ---------------------------------------------------------------- */
  /* Rute publik & autentikasi                                         */
  /* ---------------------------------------------------------------- */

  app.get('/api/health', async () => ({
    ok: true,
    name: APP_NAME,
    version: APP_VERSION,
    time: new Date(now()).toISOString(),
    catalogVersion: getCatalogVersion(db),
    items: countItems(db),
    gameData: getGameDataCounts(db),
  }));

  app.get('/api/auth/config', async (): Promise<AuthConfigResponse> => {
    const current = now();
    const nowIso = new Date(current).toISOString();
    return {
      googleClientId: config.googleClientId,
      testAuth: config.testAuth,
      gameSettings: getGameSettings(db),
      announcements: listAnnouncements(db, nowIso),
      serverTime: nowIso,
    };
  });

  app.get('/api/auth/session', async (request, reply): Promise<AuthSessionInfo> => {
    reply.header('Cache-Control', 'no-store');
    return sessionInfo(request.authSession);
  });

  app.post('/api/auth/google', async (request, reply) => {
    const body = parseWith(googleAuthSchema, request.body);
    if (!body.credential) {
      throw new HttpError(400, 'GOOGLE_CREDENTIAL_REQUIRED', 'Login memakai ID token Google (credential).');
    }
    const identity = await verifyGoogleIdentity(body.credential, config);
    if (!identity) throw new HttpError(401, 'INVALID_GOOGLE_TOKEN', 'Token login Google tidak valid atau kedaluwarsa.');
    return completeLogin(reply, identity, 'player', { device: body.device, deviceType: body.deviceType ?? null });
  });

  if (config.testAuth) {
    app.post('/api/auth/test-login', async (request, reply) => {
      const body = parseWith(testLoginSchema, request.body);
      const email = body.email.trim().toLowerCase();
      const identity = {
        sub: `test:${email}`,
        email,
        name: body.name?.trim() || email.split('@')[0] || 'Pemain',
      };
      return completeLogin(reply, identity, 'player', { deviceType: body.deviceType ?? 'test' });
    });
  }

  app.post('/api/auth/logout', async (request, reply) => {
    const session = request.authSession;
    if (session) requireCsrf(request, session);
    deleteSession(db, request.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    reply.header('Cache-Control', 'no-store');
    return sessionInfo(null);
  });

  app.post('/api/heartbeat', async (request): Promise<HeartbeatResponse> => {
    const session = requireUser(request);
    const current = now();
    const nowIso = new Date(current).toISOString();
    let deviceType: string | null = session.deviceType;
    if (request.body && typeof request.body === 'object') {
      const parsed = heartbeatSchema.safeParse(request.body);
      if (parsed.success && parsed.data.deviceType) deviceType = parsed.data.deviceType;
    }
    db.prepare(
      'UPDATE users SET last_seen_at = ?, last_active_at = ?, device_type = COALESCE(?, device_type) WHERE id = ?',
    ).run(nowIso, nowIso, deviceType, session.userId);
    db.prepare('UPDATE sessions SET device_type = COALESCE(?, device_type) WHERE token_hash = ?').run(
      deviceType,
      session.tokenHash,
    );
    return { ok: true, serverTime: nowIso, activeWithinMs: PRESENCE_WINDOW_MS };
  });

  /* ---------------------------------------------------------------- */
  /* Katalog publik                                                    */
  /* ---------------------------------------------------------------- */

  app.get('/api/catalog', async (request): Promise<CatalogResponse> => {
    const query = request.query as { since?: string };
    const since = Number(query.since ?? 0);
    if (!Number.isFinite(since) || since < 0) {
      throw new HttpError(400, 'INVALID_CURSOR', 'Parameter since tidak valid.');
    }
    return getCatalogSince(db, Math.floor(since), now());
  });

  app.get('/api/uploads/:file', async (request, reply) => {
    const { file } = request.params as { file: string };
    const upload = resolveStoredProof(config.uploadDir, file);
    if (!upload) throw new HttpError(404, 'UPLOAD_NOT_FOUND', 'Berkas bukti tidak ditemukan.');
    reply
      .header('Content-Type', upload.mime)
      .header('Cache-Control', 'public, max-age=86400, immutable')
      .header('Content-Security-Policy', "default-src 'none'; sandbox");
    return reply.send(fs.createReadStream(upload.filePath));
  });

  /* ---------------------------------------------------------------- */
  /* Sinkronisasi data pengguna                                        */
  /* ---------------------------------------------------------------- */

  app.get('/api/sync', async (request): Promise<UserDataSnapshot> => {
    const session = requireUser(request);
    return getUserSnapshot(db, session.userId, now());
  });

  app.post('/api/sync', async (request): Promise<SyncResponse> => {
    const session = requireUserMutation(request);
    const body = parseWith(syncRequestSchema, request.body ?? {});
    return applySync(db, session.userId, body, now());
  });

  /* ---------------------------------------------------------------- */
  /* Usulan item                                                       */
  /* ---------------------------------------------------------------- */

  app.post('/api/submissions', async (request, reply) => {
    const session = requireUserMutation(request);
    if (session.user.role === 'admin') {
      throw new HttpError(403, 'ADMIN_CANNOT_SUBMIT', 'Akun admin tidak dapat mengirim usulan item.');
    }
    const body = parseWith(submissionCreateSchema, request.body);
    const created = createSubmission(db, {
      kind: body.kind,
      itemId: body.itemId ?? null,
      name: body.name,
      nameId: body.nameId,
      type: body.type,
      stackSize: body.stackSize,
      processMaterial: body.processMaterial,
      processPoint: body.processPoint,
      sellPrice: body.sellPrice,
      sources: body.sources,
      note: body.note,
      proofUrl: body.proofUrl ?? null,
      proofImage: body.proofImage ?? null,
      user: session.user,
      uploadDir: config.uploadDir,
      proofMaxBytes: config.proofMaxBytes,
      submissionLimitPerDay: getGameSettings(db).submissionLimitPerDay,
      now: now(),
    });
    return reply.status(201).send(created);
  });

  app.get('/api/submissions/mine', async (request) => {
    const session = requireUser(request);
    return { submissions: listUserSubmissions(db, session.userId) };
  });

  app.get('/api/submissions/:id', async (request) => {
    const session = requireUser(request);
    const { id } = request.params as { id: string };
    const row = getSubmissionRow(db, id);
    if (!row || (row.user_id !== session.userId && session.user.role !== 'admin')) {
      throw new HttpError(404, 'SUBMISSION_NOT_FOUND', 'Usulan tidak ditemukan.');
    }
    return getSubmissionStatus(db, id, session.user)!;
  });

  app.post('/api/submissions/:id/cancel', async (request) => {
    const session = requireUserMutation(request);
    const { id } = request.params as { id: string };
    return cancelSubmission(db, id, session.user, new Date(now()).toISOString());
  });

  /* ---------------------------------------------------------------- */
  /* Login admin (tanpa sesi admin)                                    */
  /* ---------------------------------------------------------------- */

  app.post('/api/admin/login', async (request, reply) => {
    const raw = (request.body ?? {}) as Record<string, unknown>;
    let identity: { sub: string; email: string; name: string } | null = null;
    let deviceType: string | null = typeof raw.deviceType === 'string' ? raw.deviceType : null;
    if (config.testAuth && typeof raw.email === 'string' && !raw.credential) {
      const body = parseWith(testLoginSchema, raw);
      const email = body.email.trim().toLowerCase();
      identity = { sub: `test:${email}`, email, name: body.name?.trim() || email.split('@')[0] || 'Admin' };
      deviceType = body.deviceType ?? deviceType;
    } else {
      const body = parseWith(googleAuthSchema, raw);
      if (!body.credential) throw new HttpError(400, 'GOOGLE_CREDENTIAL_REQUIRED', 'Login admin memakai ID token Google.');
      identity = await verifyGoogleIdentity(body.credential, config);
      if (!identity) throw new HttpError(401, 'INVALID_GOOGLE_TOKEN', 'Token login Google tidak valid atau kedaluwarsa.');
      deviceType = body.deviceType ?? deviceType;
    }
    return completeLogin(reply, identity, 'admin', { deviceType });
  });

  app.post('/api/admin/logout', async (request, reply) => {
    const session = requireAdminMutation(request);
    deleteSession(db, request.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    reply.header('Cache-Control', 'no-store');
    addAudit(db, {
      actorEmail: session.user.email,
      action: 'auth.logout',
      objectType: 'user',
      objectId: session.userId,
      at: new Date(now()).toISOString(),
    });
    return sessionInfo(null);
  });

  /* ---------------------------------------------------------------- */
  /* Rute admin (semua dilindungi sesi + peran admin)                  */
  /* ---------------------------------------------------------------- */

  void app.register(async (admin) => {
    admin.addHook('preHandler', async (request) => {
      requireAdmin(request);
    });

    admin.get('/session', async (request): Promise<AuthSessionInfo> => sessionInfo(request.authSession));

    admin.get('/dashboard', async (): Promise<AdminDashboard> => getDashboard(db, now()));

    admin.get('/submissions', async (request): Promise<AdminSubmissionsResponse> => {
      const query = request.query as { status?: string };
      const allowed = ['menunggu', 'disetujui', 'ditolak', 'dibatalkan', 'semua'] as const;
      const status = (query.status ?? 'menunggu') as (typeof allowed)[number];
      if (!allowed.includes(status)) throw new HttpError(400, 'INVALID_STATUS', 'Filter status tidak valid.');
      return listSubmissions(db, status);
    });

    admin.patch('/submissions/:id', async (request) => {
      const session = requireAdminMutation(request);
      const { id } = request.params as { id: string };
      const patch = parseWith(adminSubmissionPatchSchema, request.body);
      const nowIso = new Date(now()).toISOString();
      const submission = patchSubmission(db, id, patch, nowIso);
      addAudit(db, {
        actorEmail: session.user.email,
        action: 'submission.edit',
        objectType: 'submission',
        objectId: id,
        newValue: patch,
        at: nowIso,
      });
      return { submission };
    });

    admin.post('/submissions/:id/approve', async (request) => {
      const session = requireAdminMutation(request);
      const { id } = request.params as { id: string };
      const body = parseWith(adminApproveSchema, request.body ?? {});
      return approveSubmission(
        db,
        id,
        { fields: body.fields, force: body.force },
        session.user.email,
        new Date(now()).toISOString(),
      );
    });

    admin.post('/submissions/:id/reject', async (request) => {
      const session = requireAdminMutation(request);
      const { id } = request.params as { id: string };
      const body = parseWith(adminRejectSchema, request.body);
      const submission = rejectSubmission(db, id, body.reason, session.user.email, new Date(now()).toISOString());
      return { submission };
    });

    admin.get('/items', async (request): Promise<AdminItemsResponse> => {
      const query = request.query as {
        q?: string;
        limit?: string;
        offset?: string;
        includeInactive?: string;
        onlyInactive?: string;
        origin?: string;
      };
      return listAdminItems(db, {
        q: query.q,
        limit: parseOptionalNumber(query.limit),
        offset: parseOptionalNumber(query.offset),
        includeInactive: query.includeInactive === '1' || query.includeInactive === 'true' || query.onlyInactive === '1',
        onlyInactive: query.onlyInactive === '1' || query.onlyInactive === 'true',
        origin: query.origin,
      });
    });

    admin.post('/items', async (request, reply) => {
      const session = requireAdminMutation(request);
      const fields = parseWith(adminItemCreateSchema, request.body);
      const item = createAdminItem(db, fields, session.user.email, new Date(now()).toISOString());
      return reply.status(201).send({ item });
    });

    admin.patch('/items/:id', async (request) => {
      const session = requireAdminMutation(request);
      const { id } = request.params as { id: string };
      const itemId = Number(id);
      if (!Number.isInteger(itemId) || itemId <= 0) {
        throw new HttpError(400, 'INVALID_ITEM_ID', 'ID item tidak valid.');
      }
      const patch = parseWith(adminItemPatchSchema, request.body);
      const item = updateAdminItem(db, itemId, patch, session.user.email, new Date(now()).toISOString());
      return { item };
    });

    admin.get('/items/:id/history', async (request) => {
      const { id } = request.params as { id: string };
      const itemId = Number(id);
      if (!Number.isInteger(itemId) || itemId <= 0) {
        throw new HttpError(400, 'INVALID_ITEM_ID', 'ID item tidak valid.');
      }
      return getItemHistory(db, itemId);
    });

    admin.post('/items/import/preview', async (request): Promise<ItemImportPreview> => {
      const body = (request.body ?? {}) as { items?: unknown };
      const items = Array.isArray(request.body) ? request.body : body.items;
      if (!Array.isArray(items)) throw new HttpError(400, 'INVALID_IMPORT_FILE', 'Berkas impor harus berisi array item.');
      return previewImport(db, items);
    });

    admin.post('/items/import/commit', async (request): Promise<ItemImportResult> => {
      const session = requireAdminMutation(request);
      const body = (request.body ?? {}) as { items?: unknown };
      const items = Array.isArray(request.body) ? request.body : body.items;
      if (!Array.isArray(items)) throw new HttpError(400, 'INVALID_IMPORT_FILE', 'Berkas impor harus berisi array item.');
      return commitImport(db, items, config.gameDataDir, session.user.email, new Date(now()).toISOString());
    });

    admin.get('/users', async () => listUsers(db, now()));

    admin.post('/users/:id/block', async (request) => {
      const session = requireAdminMutation(request);
      const { id } = request.params as { id: string };
      const user = setUserBlocked(db, id, true, session.user.email, new Date(now()).toISOString());
      return { user };
    });

    admin.post('/users/:id/unblock', async (request) => {
      const session = requireAdminMutation(request);
      const { id } = request.params as { id: string };
      const user = setUserBlocked(db, id, false, session.user.email, new Date(now()).toISOString());
      return { user };
    });

    admin.post('/users/:id/revoke-sessions', async (request) => {
      const session = requireAdminMutation(request);
      const { id } = request.params as { id: string };
      const removed = revokeUserSessions(db, id, session.user.email, new Date(now()).toISOString());
      return { removed };
    });

    admin.get('/audit', async (request) => {
      const query = request.query as { limit?: string; offset?: string };
      return listAuditLogs(db, {
        limit: parseOptionalNumber(query.limit),
        offset: parseOptionalNumber(query.offset),
      });
    });

    admin.get('/settings', async () => ({ gameSettings: getGameSettings(db) }));

    admin.put('/settings', async (request) => {
      const session = requireAdminMutation(request);
      const patch = parseWith(gameSettingsPatchSchema, request.body);
      const gameSettings = updateGameSettings(db, patch, session.user.email, new Date(now()).toISOString());
      return { gameSettings };
    });

    admin.get('/announcements', async () => ({ announcements: listAllAnnouncements(db) }));

    admin.post('/announcements', async (request, reply) => {
      const session = requireAdminMutation(request);
      const input = parseWith(announcementInputSchema, request.body);
      const announcement = createAnnouncement(db, input, session.user.email, new Date(now()).toISOString());
      return reply.status(201).send({ announcement });
    });

    admin.patch('/announcements/:id', async (request) => {
      const session = requireAdminMutation(request);
      const { id } = request.params as { id: string };
      const input = parseWith(announcementInputSchema.partial(), request.body);
      const announcement = patchAnnouncement(db, id, input, session.user.email, new Date(now()).toISOString());
      return { announcement };
    });

    admin.delete('/announcements/:id', async (request) => {
      const session = requireAdminMutation(request);
      const { id } = request.params as { id: string };
      deleteAnnouncement(db, id, session.user.email, new Date(now()).toISOString());
      return { ok: true };
    });

    admin.get('/backup', async (_request, reply) => {
      const backup = buildAdminBackup(db, now());
      const stamp = backup.exportedAt.slice(0, 10);
      reply
        .header('Content-Type', 'application/json; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="toram-tracker-backup-${stamp}.json"`)
        .header('Cache-Control', 'no-store');
      return reply.send(JSON.stringify(backup, null, 2));
    });

    admin.get('/game-data', async () => getGameDataCounts(db));
  }, { prefix: '/api/admin' });

  /* ---------------------------------------------------------------- */
  /* Web statis (PWA pemain) + aplikasi admin terpisah + fallback SPA   */
  /* ---------------------------------------------------------------- */

  app.setNotFoundHandler((request: FastifyRequest, reply: FastifyReply) => {
    const url = request.url.split('?')[0] ?? '';
    if (url.startsWith('/api/')) {
      return reply.status(404).send(errorBody('NOT_FOUND', 'Endpoint tidak ditemukan.'));
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return reply.status(404).send(errorBody('NOT_FOUND', 'Halaman tidak ditemukan.'));
    }
    if (url === '/admin' || url.startsWith('/admin/')) {
      if (config.adminDistDir && fs.existsSync(path.join(config.adminDistDir, 'index.html'))) {
        reply.header('Cache-Control', 'no-cache');
        return reply
          .type('text/html; charset=utf-8')
          .send(fs.readFileSync(path.join(config.adminDistDir, 'index.html')));
      }
      return reply.status(404).send(errorBody('ADMIN_NOT_BUILT', 'Aplikasi admin belum dibangun. Jalankan `npm run build`.'));
    }
    if (
      config.webDistDir &&
      fs.existsSync(path.join(config.webDistDir, 'index.html'))
    ) {
      if (url.startsWith('/assets/')) {
        return reply.status(404).send(errorBody('NOT_FOUND', 'Berkas tidak ditemukan.'));
      }
      reply.header('Cache-Control', 'no-cache');
      return reply.type('text/html; charset=utf-8').send(fs.readFileSync(path.join(config.webDistDir, 'index.html')));
    }
    return reply.status(404).send(errorBody('NOT_FOUND', 'Halaman tidak ditemukan.'));
  });

  if (config.webDistDir && fs.existsSync(config.webDistDir)) {
    void app.register(fastifyStatic, {
      root: config.webDistDir,
      prefix: '/',
      wildcard: false,
      setHeaders(res, filePath) {
        const target = res as unknown as {
          setHeader?: (name: string, value: string) => void;
          header?: (name: string, value: string) => void;
        };
        const set = target.setHeader ?? target.header;
        if (!set) return;
        const base = path.basename(filePath);
        if (base === 'index.html' || base === 'sw.js' || base === 'manifest.webmanifest' || base === 'registerSW.js') {
          set.call(res, 'Cache-Control', 'no-cache');
        } else if (filePath.includes(`${path.sep}assets${path.sep}`) || filePath.includes(`${path.sep}workbox-`)) {
          set.call(res, 'Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    });
  }

  if (config.adminDistDir && fs.existsSync(config.adminDistDir)) {
    void app.register(fastifyStatic, {
      root: config.adminDistDir,
      prefix: '/admin/',
      wildcard: false,
      decorateReply: false,
      setHeaders(res, filePath) {
        const target = res as unknown as {
          setHeader?: (name: string, value: string) => void;
          header?: (name: string, value: string) => void;
        };
        const set = target.setHeader ?? target.header;
        if (!set) return;
        const base = path.basename(filePath);
        if (base === 'index.html') set.call(res, 'Cache-Control', 'no-cache');
        else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          set.call(res, 'Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    });
  }

  app.addHook('onClose', async () => {
    db.close();
  });

  return { app, db, config };
}
