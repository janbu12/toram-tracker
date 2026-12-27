import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { AuthSessionInfo, User, UserRole, UserStatus } from '@toram/core';
import type { Db } from '../db.js';
import type { GoogleIdentity, ServerConfig } from '../config.js';

export const SESSION_COOKIE = 'tt_session';

export interface UserRow {
  id: string;
  google_sub: string;
  email: string;
  name: string;
  role: UserRole;
  status: UserStatus;
  created_at: string;
  last_active_at: string | null;
  last_seen_at: string | null;
  device_type: string | null;
}

export interface UserSession {
  tokenHash: string;
  userId: string;
  csrfToken: string;
  device: string;
  deviceType: string | null;
  createdAt: number;
  expiresAt: number;
  user: User;
}

export function toUser(row: UserRow, now?: number): User {
  const lastSeenMs = row.last_seen_at ? Date.parse(row.last_seen_at) : NaN;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    status: row.status,
    createdAt: row.created_at,
    lastActiveAt: row.last_active_at,
    lastSeenAt: row.last_seen_at,
    deviceType: row.device_type,
    ...(now !== undefined
      ? { activeNow: Number.isFinite(lastSeenMs) && now - lastSeenMs >= 0 && now - lastSeenMs <= 3 * 60 * 1000 }
      : {}),
  };
}

export async function getUserRowById(db: Db, id: string): Promise<UserRow | undefined> {
  return (await db.prepare('SELECT * FROM users WHERE id = ?').get(id)) as unknown as UserRow | undefined;
}

export async function getUserRowByEmail(db: Db, email: string): Promise<UserRow | undefined> {
  return (await db.prepare('SELECT * FROM users WHERE email = ?').get(email.trim().toLowerCase())) as
    | UserRow
    | undefined;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function safeTokenEquals(a: string | undefined, b: string): boolean {
  if (!a) return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Buat atau perbarui pengguna dari identitas Google. Peran admin hanya
 * diberikan kepada email yang persis sama dengan ADMIN_EMAIL di server.
 */
export async function upsertGoogleUser(
  db: Db,
  identity: GoogleIdentity,
  adminEmail: string | null,
  nowIso: string,
  meta: { deviceType?: string | null; markActive?: boolean } = {},
): Promise<User> {
  const email = identity.email.trim().toLowerCase();
  const role: UserRole = adminEmail && email === adminEmail ? 'admin' : 'pemain';
  const existing = (await db
    .prepare('SELECT * FROM users WHERE google_sub = ? OR email = ? ORDER BY CASE WHEN google_sub = ? THEN 0 ELSE 1 END LIMIT 1')
    .get(identity.sub, email, identity.sub)) as unknown as UserRow | undefined;
  const deviceType = meta.deviceType?.trim() || null;
  if (existing) {
    await db.prepare(
      `UPDATE users SET google_sub = ?, email = ?, name = ?, role = ?, last_active_at = ?, last_seen_at = ?, device_type = COALESCE(?, device_type)
       WHERE id = ?`,
    ).run(
      identity.sub,
      email,
      identity.name || existing.name || email.split('@')[0] || 'Pemain',
      role,
      meta.markActive === false ? existing.last_active_at : nowIso,
      meta.markActive === false ? existing.last_seen_at : nowIso,
      deviceType,
      existing.id,
    );
    return toUser((await getUserRowById(db, existing.id))!);
  }
  const id = `u_${randomBytes(12).toString('hex')}`;
  await db.prepare(
    `INSERT INTO users (id, google_sub, email, name, role, status, created_at, last_active_at, last_seen_at, device_type)
     VALUES (?, ?, ?, ?, ?, 'aktif', ?, ?, ?, ?)`,
  ).run(
    id,
    identity.sub,
    email,
    identity.name || email.split('@')[0] || 'Pemain',
    role,
    nowIso,
    meta.markActive === false ? null : nowIso,
    meta.markActive === false ? null : nowIso,
    deviceType,
  );
  return toUser((await getUserRowById(db, id))!);
}

export async function createSession(
  db: Db,
  userId: string,
  now: number,
  ttlMs: number,
  meta: { device?: string; deviceType?: string | null } = {},
): Promise<{ token: string; csrfToken: string; expiresAt: number }> {
  await db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
  const token = randomBytes(32).toString('hex');
  const csrfToken = randomBytes(24).toString('hex');
  const expiresAt = now + ttlMs;
  await db.prepare(
    'INSERT INTO sessions (token_hash, user_id, csrf_token, device, device_type, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(sha256(token), userId, csrfToken, meta.device ?? '', meta.deviceType ?? null, now, expiresAt);
  return { token, csrfToken, expiresAt };
}

export async function getSession(db: Db, token: string | undefined, now: number): Promise<UserSession | null> {
  if (!token) return null;
  const row = (await db
    .prepare(
      `SELECT s.token_hash, s.user_id, s.csrf_token, s.device, s.device_type AS session_device_type,
              s.created_at AS session_created_at, s.expires_at,
              u.id, u.google_sub, u.email, u.name, u.role, u.status, u.created_at,
              u.last_active_at, u.last_seen_at, u.device_type
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
    )
    .get(sha256(token))) as unknown as
    | (UserRow & {
        token_hash: string;
        user_id: string;
        csrf_token: string;
        device: string;
        session_device_type: string | null;
        session_created_at: number;
        expires_at: number;
      })
    | undefined;
  if (!row) return null;
  if (row.expires_at <= now) {
    await db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(row.token_hash);
    return null;
  }
  return {
    tokenHash: row.token_hash,
    userId: row.user_id,
    csrfToken: row.csrf_token,
    device: row.device,
    deviceType: row.session_device_type ?? row.device_type ?? null,
    createdAt: row.session_created_at,
    expiresAt: row.expires_at,
    user: toUser(row),
  };
}

/** Batas sesi admin yang lebih pendek dari sesi pemain. */
export function isAdminSessionExpired(session: UserSession, config: ServerConfig, now: number): boolean {
  return now - session.createdAt > config.adminSessionTtlMs;
}

export async function deleteSession(db: Db, token: string | undefined): Promise<void> {
  if (!token) return;
  await db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
}

export async function deleteUserSessions(db: Db, userId: string): Promise<number> {
  const result = await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  return Number(result.changes ?? 0);
}

export function sessionInfo(session: UserSession | null): AuthSessionInfo {
  if (!session) return { authenticated: false, user: null, csrfToken: null, expiresAt: null };
  const row = session.user;
  return {
    authenticated: true,
    user: row,
    csrfToken: session.csrfToken,
    expiresAt: new Date(session.expiresAt).toISOString(),
  };
}

/* ------------------------------------------------------------------ */
/* Verifikasi token Google (server-side)                               */
/* ------------------------------------------------------------------ */

interface TokenInfoPayload {
  aud?: string;
  sub?: string;
  email?: string;
  email_verified?: string | boolean;
  name?: string;
  exp?: string | number;
  iss?: string;
  error_description?: string;
}

/**
 * Verifikasi ID token Google lewat endpoint tokeninfo resmi. Memastikan
 * `aud` sama dengan GOOGLE_CLIENT_ID, penerbit Google, belum kedaluwarsa,
 * dan email sudah terverifikasi.
 */
export async function verifyGoogleIdToken(credential: string, config: ServerConfig): Promise<GoogleIdentity | null> {
  if (!config.googleClientId) return null;
  try {
    const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return null;
    const payload = (await response.json()) as TokenInfoPayload;
    if (!payload || payload.error_description) return null;
    if (payload.aud !== config.googleClientId) return null;
    if (payload.iss !== 'accounts.google.com' && payload.iss !== 'https://accounts.google.com') return null;
    const exp = Number(payload.exp);
    if (!Number.isFinite(exp) || exp * 1000 <= config.now()) return null;
    if (payload.email_verified !== true && payload.email_verified !== 'true') return null;
    if (!payload.sub || !payload.email) return null;
    return { sub: payload.sub, email: payload.email, name: payload.name?.trim() || payload.email.split('@')[0] || 'Pemain' };
  } catch {
    return null;
  }
}

export function verifyGoogleIdentity(credential: string, config: ServerConfig): Promise<GoogleIdentity | null> {
  if (config.verifyGoogleToken) return config.verifyGoogleToken(credential, config);
  return verifyGoogleIdToken(credential, config);
}
