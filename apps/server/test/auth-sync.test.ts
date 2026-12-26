import { afterEach, describe, expect, it } from 'vitest';
import type { AuthConfigResponse, AuthSessionInfo, UserDataSnapshot } from '@toram/core';
import {
  ADMIN_EMAIL,
  T0,
  createTestContext,
  loginAdmin,
  loginPlayer,
  withSession,
} from './helpers.js';
import type { TestContext } from './helpers.js';

let ctx: TestContext | null = null;

afterEach(async () => {
  if (ctx) await ctx.close();
  ctx = null;
});

const ACCOUNT = {
  id: 'acc-1',
  name: 'Gudang Utama',
  role: 'gudang',
  ticketActiveUntil: null,
  archivedAt: null,
  createdAt: new Date(T0).toISOString(),
  updatedAt: new Date(T0).toISOString(),
};

const CUSTOMER = {
  id: 'cust-1',
  nameIGN: 'Budi',
  note: '',
  createdAt: new Date(T0).toISOString(),
  updatedAt: new Date(T0).toISOString(),
};

function makeOrder(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    customerId: 'cust-1',
    itemId: 4026,
    quantityUnits: 500,
    price: 1000,
    dueDate: '2026-12-31',
    deliveryMethod: 'gift',
    notes: '',
    cancelledAt: null,
    paidAt: null,
    createdAt: new Date(T0).toISOString(),
    updatedAt: new Date(T0).toISOString(),
    ...overrides,
  };
}

describe('auth Google & sesi', () => {
  it('config publik memuat client id, game settings default, dan pengumuman', async () => {
    ctx = createTestContext();
    const res = await ctx.app.inject({ method: 'GET', url: '/api/auth/config' });
    expect(res.statusCode).toBe(200);
    const body = res.json<AuthConfigResponse>();
    expect(body.googleClientId).toBe('test-google-client');
    expect(body.testAuth).toBe(true);
    expect(body.gameSettings).toMatchObject({
      giftLimitPerDay: 100,
      giftResetTime: '03:00',
      tradeMaxStacksPerTrade: 4,
      submissionLimitPerDay: 5,
    });
    expect(body.announcements).toEqual([]);
  });

  it('login pemain via test-login membuat sesi cookie httpOnly dan dapat dibaca di /api/auth/session', async () => {
    ctx = createTestContext();
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/test-login',
      payload: { email: 'Player@Example.com', name: 'Pemain Satu', deviceType: 'laptop' },
    });
    expect(res.statusCode).toBe(200);
    const setCookie = String(res.headers['set-cookie']);
    expect(setCookie).toContain('tt_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    const body = res.json<AuthSessionInfo>();
    expect(body.authenticated).toBe(true);
    expect(body.user).toMatchObject({ email: 'player@example.com', name: 'Pemain Satu', role: 'pemain', status: 'aktif' });
    const cookie = setCookie.split(';')[0]!;

    const session = await ctx.app.inject({ method: 'GET', url: '/api/auth/session', headers: { cookie } });
    expect(session.json<AuthSessionInfo>().authenticated).toBe(true);
    expect(session.json<AuthSessionInfo>().user?.email).toBe('player@example.com');
  });

  it('guest (tanpa sesi) mendapat authenticated=false dan 401 di endpoint pengguna', async () => {
    ctx = createTestContext();
    const session = await ctx.app.inject({ method: 'GET', url: '/api/auth/session' });
    expect(session.json<AuthSessionInfo>()).toEqual({ authenticated: false, user: null, csrfToken: null, expiresAt: null });
    const sync = await ctx.app.inject({ method: 'GET', url: '/api/sync' });
    expect(sync.statusCode).toBe(401);
  });

  it('/api/auth/test-login tidak tersedia bila AUTH_TEST_MODE tidak aktif', async () => {
    ctx = createTestContext({ testAuth: false });
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/test-login',
      payload: { email: 'a@example.com' },
    });
    expect(res.statusCode).toBe(404);
  });

  it('verifikasi token Google di server: token valid masuk, token tidak valid 401', async () => {
    ctx = createTestContext({
      testAuth: false,
      verifyGoogleToken: async (credential) => {
        if (credential === 'valid-google-token') {
          return { sub: 'g-123', email: 'google.user@example.com', name: 'Google User' };
        }
        return null;
      },
    });
    const bad = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/google',
      payload: { credential: 'invalid-token' },
    });
    expect(bad.statusCode).toBe(401);
    expect(bad.json().error.code).toBe('INVALID_GOOGLE_TOKEN');

    const good = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/google',
      payload: { credential: 'valid-google-token', deviceType: 'phone' },
    });
    expect(good.statusCode).toBe(200);
    const body = good.json<AuthSessionInfo>();
    expect(body.user).toMatchObject({ email: 'google.user@example.com', role: 'pemain', deviceType: 'phone' });

    // Login kedua dengan sub Google sama tidak membuat pengguna ganda.
    const again = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/google',
      payload: { credential: 'valid-google-token' },
    });
    expect(again.json<AuthSessionInfo>().user?.id).toBe(body.user?.id);
  });

  it('admin hanya untuk email ADMIN_EMAIL; email lain ditolak saat login admin', async () => {
    ctx = createTestContext();
    const nonAdmin = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/login',
      payload: { email: 'bukan.admin@example.com' },
    });
    expect(nonAdmin.statusCode).toBe(403);
    expect(nonAdmin.json().error.code).toBe('FORBIDDEN');

    const admin = await loginAdmin(ctx);
    expect(admin.user.role).toBe('admin');
    expect(admin.user.email).toBe(ADMIN_EMAIL);
  });

  it('mutasi pengguna membutuhkan token CSRF', async () => {
    ctx = createTestContext();
    const player = await loginPlayer(ctx, 'csrf@example.com');
    const noCsrf = await ctx.app.inject({
      method: 'POST',
      url: '/api/sync',
      headers: { cookie: player.cookie },
      payload: { mutations: [] },
    });
    expect(noCsrf.statusCode).toBe(403);
    expect(noCsrf.json().error.code).toBe('CSRF_INVALID');
    const wrongCsrf = await ctx.app.inject({
      method: 'POST',
      url: '/api/sync',
      headers: { cookie: player.cookie, 'x-csrf-token': 'salah' },
      payload: { mutations: [] },
    });
    expect(wrongCsrf.statusCode).toBe(403);
    const ok = await ctx.app.inject({
      method: 'POST',
      url: '/api/sync',
      headers: withSession(player),
      payload: { mutations: [] },
    });
    expect(ok.statusCode).toBe(200);
  });

  it('logout menghapus sesi dan cookie', async () => {
    ctx = createTestContext();
    const player = await loginPlayer(ctx, 'logout@example.com');
    const res = await ctx.app.inject({ method: 'POST', url: '/api/auth/logout', headers: withSession(player), payload: {} });
    expect(res.statusCode).toBe(200);
    const after = await ctx.app.inject({ method: 'GET', url: '/api/auth/session', headers: { cookie: player.cookie } });
    expect(after.json<AuthSessionInfo>().authenticated).toBe(false);
  });
});

describe('isolasi admin & pemblokiran', () => {
  it('endpoint admin: 401 tanpa sesi, 403 untuk pemain, 200 untuk admin', async () => {
    ctx = createTestContext();
    const anon = await ctx.app.inject({ method: 'GET', url: '/api/admin/dashboard' });
    expect(anon.statusCode).toBe(401);

    const player = await loginPlayer(ctx, 'pemain@example.com');
    const asPlayer = await ctx.app.inject({
      method: 'GET',
      url: '/api/admin/dashboard',
      headers: { cookie: player.cookie },
    });
    expect(asPlayer.statusCode).toBe(403);

    // Pemain juga tidak bisa memutasi data admin.
    const mutate = await ctx.app.inject({
      method: 'PUT',
      url: '/api/admin/settings',
      headers: withSession(player),
      payload: { giftLimitPerDay: 5 },
    });
    expect(mutate.statusCode).toBe(403);

    const admin = await loginAdmin(ctx);
    const asAdmin = await ctx.app.inject({
      method: 'GET',
      url: '/api/admin/dashboard',
      headers: { cookie: admin.cookie },
    });
    expect(asAdmin.statusCode).toBe(200);
    expect(asAdmin.json().users.total).toBe(2);
  });

  it('mutasi admin membutuhkan CSRF', async () => {
    ctx = createTestContext();
    const admin = await loginAdmin(ctx);
    const res = await ctx.app.inject({
      method: 'PUT',
      url: '/api/admin/settings',
      headers: { cookie: admin.cookie },
      payload: { giftLimitPerDay: 50 },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('CSRF_INVALID');
  });

  it('sesi admin lebih pendek dari sesi pemain', async () => {
    ctx = createTestContext({ adminSessionTtlMs: 10 * 60 * 1000 });
    const admin = await loginAdmin(ctx);
    const player = await loginPlayer(ctx, 'panjang@example.com');
    ctx.advance(11 * 60 * 1000);
    const adminRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/admin/dashboard',
      headers: { cookie: admin.cookie },
    });
    expect(adminRes.statusCode).toBe(401);
    expect(['UNAUTHORIZED', 'ADMIN_SESSION_EXPIRED']).toContain(adminRes.json().error.code);
    const playerRes = await ctx.app.inject({ method: 'GET', url: '/api/sync', headers: { cookie: player.cookie } });
    expect(playerRes.statusCode).toBe(200);
  });

  it('pengguna diblokir ditolak di API dan tidak bisa login lagi; unblock memulihkan', async () => {
    ctx = createTestContext();
    const admin = await loginAdmin(ctx);
    const player = await loginPlayer(ctx, 'nakal@example.com');
    // Pastikan pemain bisa mengakses API sebelum diblokir.
    expect((await ctx.app.inject({ method: 'GET', url: '/api/sync', headers: { cookie: player.cookie } })).statusCode).toBe(200);

    const block = await ctx.app.inject({
      method: 'POST',
      url: `/api/admin/users/${player.user.id}/block`,
      headers: withSession(admin),
      payload: {},
    });
    expect(block.statusCode).toBe(200);
    expect(block.json().user.status).toBe('diblokir');

    const afterBlock = await ctx.app.inject({ method: 'GET', url: '/api/sync', headers: { cookie: player.cookie } });
    expect([401, 403]).toContain(afterBlock.statusCode);

    const relogin = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/test-login',
      payload: { email: 'nakal@example.com' },
    });
    expect(relogin.statusCode).toBe(403);
    expect(relogin.json().error.code).toBe('ACCOUNT_BLOCKED');

    const unblock = await ctx.app.inject({
      method: 'POST',
      url: `/api/admin/users/${player.user.id}/unblock`,
      headers: withSession(admin),
      payload: {},
    });
    expect(unblock.statusCode).toBe(200);
    const fresh = await loginPlayer(ctx, 'nakal@example.com');
    const ok = await ctx.app.inject({ method: 'GET', url: '/api/sync', headers: { cookie: fresh.cookie } });
    expect(ok.statusCode).toBe(200);
  });

  it('admin tidak bisa memblokir akun admin', async () => {
    ctx = createTestContext();
    const admin = await loginAdmin(ctx);
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/admin/users/${admin.user.id}/block`,
      headers: withSession(admin),
      payload: {},
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('CANNOT_BLOCK_ADMIN');
  });

  it('revoke-sessions mencabut semua sesi pengguna', async () => {
    ctx = createTestContext();
    const admin = await loginAdmin(ctx);
    const p1 = await loginPlayer(ctx, 'multi@example.com');
    const p2 = await loginPlayer(ctx, 'multi@example.com');
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/admin/users/${p1.user.id}/revoke-sessions`,
      headers: withSession(admin),
      payload: {},
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().removed).toBe(2);
    for (const session of [p1, p2]) {
      const check = await ctx.app.inject({ method: 'GET', url: '/api/sync', headers: { cookie: session.cookie } });
      expect(check.statusCode).toBe(401);
    }
  });
});

describe('heartbeat & status aktif', () => {
  it('pengguna dianggap aktif sekarang bila sinyal dalam 3 menit, lalu hilang', async () => {
    ctx = createTestContext();
    const admin = await loginAdmin(ctx);
    const player = await loginPlayer(ctx, 'aktif@example.com', 'Aktif', 'phone');
    const list = async () => {
      const res = await ctx!.app.inject({ method: 'GET', url: '/api/admin/users', headers: { cookie: admin.cookie } });
      return res.json() as { users: Array<{ id: string; activeNow?: boolean; deviceType?: string | null; lastSeenAt: string | null }>; activeNowIds: string[] };
    };
    let data = await list();
    expect(data.activeNowIds).toContain(player.user.id);
    expect(data.users.find((u) => u.id === player.user.id)).toMatchObject({ activeNow: true, deviceType: 'phone' });

    // Tepat di batas 3 menit masih aktif.
    ctx.advance(3 * 60 * 1000);
    data = await list();
    expect(data.activeNowIds).toContain(player.user.id);

    // Lewat 3 menit tanpa sinyal -> tidak aktif.
    ctx.advance(1);
    data = await list();
    expect(data.activeNowIds).not.toContain(player.user.id);
    expect(data.users.find((u) => u.id === player.user.id)?.activeNow).toBe(false);

    // Heartbeat mengembalikan status aktif.
    const hb = await ctx.app.inject({
      method: 'POST',
      url: '/api/heartbeat',
      headers: { cookie: player.cookie },
      payload: { deviceType: 'desktop' },
    });
    expect(hb.statusCode).toBe(200);
    expect(hb.json()).toMatchObject({ ok: true, activeWithinMs: 180000 });
    data = await list();
    expect(data.activeNowIds).toContain(player.user.id);
    expect(data.users.find((u) => u.id === player.user.id)?.deviceType).toBe('desktop');
  });
});

describe('sinkronisasi data pengguna', () => {
  it('push mutasi idempoten: terkirim sekali walau diulang', async () => {
    ctx = createTestContext();
    const player = await loginPlayer(ctx, 'sync@example.com');
    const mutations = [
      { id: 'mut-account-1', collection: 'accounts', entityId: ACCOUNT.id, op: 'upsert', data: ACCOUNT },
      { id: 'mut-customer-1', collection: 'customers', entityId: CUSTOMER.id, op: 'upsert', data: CUSTOMER },
      { id: 'mut-order-1', collection: 'orders', entityId: 'order-1', op: 'upsert', data: makeOrder('order-1') },
    ];
    const first = await ctx.app.inject({
      method: 'POST',
      url: '/api/sync',
      headers: withSession(player),
      payload: { mutations },
    });
    expect(first.statusCode).toBe(200);
    const firstBody = first.json();
    expect(firstBody.accepted).toEqual(['mut-account-1', 'mut-customer-1', 'mut-order-1']);
    expect(firstBody.conflicts).toEqual([]);
    expect(firstBody.data.accounts).toHaveLength(1);
    expect(firstBody.data.orders).toHaveLength(1);
    expect(firstBody.data.orders[0].version).toBe(1);

    // Kirim ulang seluruh antrean (mis. respons pertama hilang): tidak dobel.
    const second = await ctx.app.inject({
      method: 'POST',
      url: '/api/sync',
      headers: withSession(player),
      payload: { mutations },
    });
    const secondBody = second.json();
    expect(secondBody.accepted).toEqual([]);
    expect(secondBody.skipped).toEqual(['mut-account-1', 'mut-customer-1', 'mut-order-1']);
    expect(secondBody.data.accounts).toHaveLength(1);
    expect(secondBody.data.orders).toHaveLength(1);
  });

  it('update order memeriksa versi optimistis dan melaporkan konflik', async () => {
    ctx = createTestContext();
    const player = await loginPlayer(ctx, 'optimis@example.com');
    const headers = withSession(player);
    await ctx.app.inject({
      method: 'POST',
      url: '/api/sync',
      headers,
      payload: {
        mutations: [{ id: 'm-order-new', collection: 'orders', entityId: 'order-1', op: 'upsert', data: makeOrder('order-1') }],
      },
    });

    // Update dengan baseVersion benar (1) -> versi naik ke 2.
    const update = await ctx.app.inject({
      method: 'POST',
      url: '/api/sync',
      headers,
      payload: {
        mutations: [
          {
            id: 'm-order-up-1',
            collection: 'orders',
            entityId: 'order-1',
            op: 'upsert',
            data: makeOrder('order-1', { notes: 'dari laptop' }),
            baseVersion: 1,
          },
        ],
      },
    });
    expect(update.json().accepted).toEqual(['m-order-up-1']);
    expect(update.json().data.orders[0]).toMatchObject({ notes: 'dari laptop', version: 2 });

    // Update dengan baseVersion basi (1, padahal server 2) -> konflik, data server dikembalikan.
    const stale = await ctx.app.inject({
      method: 'POST',
      url: '/api/sync',
      headers,
      payload: {
        mutations: [
          {
            id: 'm-order-up-2',
            collection: 'orders',
            entityId: 'order-1',
            op: 'upsert',
            data: makeOrder('order-1', { notes: 'dari HP' }),
            baseVersion: 1,
          },
        ],
      },
    });
    const staleBody = stale.json();
    expect(staleBody.accepted).toEqual([]);
    expect(staleBody.conflicts).toHaveLength(1);
    expect(staleBody.conflicts[0]).toMatchObject({ mutationId: 'm-order-up-2', entityId: 'order-1', version: 2 });
    expect(staleBody.conflicts[0].server.notes).toBe('dari laptop');
    expect(staleBody.data.orders[0].notes).toBe('dari laptop');
  });

  it('mutasi yang ditolak konflik dapat dikirim ulang setelah pengguna memilih versi server', async () => {
    ctx = createTestContext();
    const player = await loginPlayer(ctx, 'resolve@example.com');
    const headers = withSession(player);
    await ctx.app.inject({
      method: 'POST',
      url: '/api/sync',
      headers,
      payload: {
        mutations: [{ id: 'r-new-order', collection: 'orders', entityId: 'order-1', op: 'upsert', data: makeOrder('order-1') }],
      },
    });
    await ctx.app.inject({
      method: 'POST',
      url: '/api/sync',
      headers,
      payload: {
        mutations: [
          { id: 'r-up-order-1', collection: 'orders', entityId: 'order-1', op: 'upsert', data: makeOrder('order-1', { notes: 'A' }), baseVersion: 1 },
        ],
      },
    });
    // Konflik tidak menandai mutasi diproses, sehingga id yang sama bisa dikirim ulang dengan baseVersion baru.
    const conflict = await ctx.app.inject({
      method: 'POST',
      url: '/api/sync',
      headers,
      payload: {
        mutations: [
          { id: 'r-up-order-2', collection: 'orders', entityId: 'order-1', op: 'upsert', data: makeOrder('order-1', { notes: 'B' }), baseVersion: 1 },
        ],
      },
    });
    expect(conflict.json().conflicts).toHaveLength(1);
    const retry = await ctx.app.inject({
      method: 'POST',
      url: '/api/sync',
      headers,
      payload: {
        mutations: [
          { id: 'r-up-order-2', collection: 'orders', entityId: 'order-1', op: 'upsert', data: makeOrder('order-1', { notes: 'B' }), baseVersion: 2 },
        ],
      },
    });
    expect(retry.json().accepted).toEqual(['r-up-order-2']);
    expect(retry.json().data.orders[0]).toMatchObject({ notes: 'B', version: 3 });
  });

  it('mergeGuest mengunggah data tamu tanpa menimpa data server yang sudah ada', async () => {
    ctx = createTestContext();
    const player = await loginPlayer(ctx, 'tamu@example.com');
    const headers = withSession(player);
    // Data server yang sudah ada.
    await ctx.app.inject({
      method: 'POST',
      url: '/api/sync',
      headers,
      payload: {
        mutations: [
          { id: 'srv-customer-1', collection: 'customers', entityId: 'cust-1', op: 'upsert', data: CUSTOMER },
          { id: 'srv-account-1', collection: 'accounts', entityId: 'acc-1', op: 'upsert', data: ACCOUNT },
        ],
      },
    });
    // Data tamu: cust-1 bentrok (server menang), cust-2 baru (diunggah), order baru ikut.
    const guestCustomerConflict = { ...CUSTOMER, nameIGN: 'Nama Tamu' };
    const guestCustomerNew = { ...CUSTOMER, id: 'cust-2', nameIGN: 'Tamu Baru' };
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/sync',
      headers,
      payload: {
        mergeGuest: true,
        mutations: [
          { id: 'guest-customer-1', collection: 'customers', entityId: 'cust-1', op: 'upsert', data: guestCustomerConflict },
          { id: 'guest-customer-2', collection: 'customers', entityId: 'cust-2', op: 'upsert', data: guestCustomerNew },
          { id: 'guest-order-1', collection: 'orders', entityId: 'order-guest', op: 'upsert', data: makeOrder('order-guest', { customerId: 'cust-2' }) },
          { id: 'guest-account-1', collection: 'accounts', entityId: 'acc-1', op: 'upsert', data: { ...ACCOUNT, name: 'Timpa' } },
        ],
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.skipped).toEqual(['guest-customer-1', 'guest-account-1']);
    expect(body.accepted).toEqual(['guest-customer-2', 'guest-order-1']);
    expect(body.conflicts).toEqual([]);
    const customers = body.data.customers as Array<{ id: string; nameIGN: string }>;
    expect(customers.find((c) => c.id === 'cust-1')?.nameIGN).toBe('Budi');
    expect(customers.find((c) => c.id === 'cust-2')?.nameIGN).toBe('Tamu Baru');
    expect(body.data.orders.map((o: { id: string }) => o.id)).toEqual(['order-guest']);
    expect(body.data.accounts[0].name).toBe('Gudang Utama');
  });

  it('data pengguna A tidak dapat dibaca atau diubah pengguna B', async () => {
    ctx = createTestContext();
    const a = await loginPlayer(ctx, 'a@example.com', 'A');
    const b = await loginPlayer(ctx, 'b@example.com', 'B');
    await ctx.app.inject({
      method: 'POST',
      url: '/api/sync',
      headers: withSession(a),
      payload: {
        mutations: [
          { id: 'a-account-1', collection: 'accounts', entityId: ACCOUNT.id, op: 'upsert', data: ACCOUNT },
          { id: 'a-order-1', collection: 'orders', entityId: 'order-a', op: 'upsert', data: makeOrder('order-a') },
        ],
      },
    });
    const bView = await ctx.app.inject({ method: 'GET', url: '/api/sync', headers: { cookie: b.cookie } });
    const snapshot = bView.json<UserDataSnapshot>();
    expect(snapshot.accounts).toEqual([]);
    expect(snapshot.orders).toEqual([]);

    // B mengirim mutasi dengan id entitas yang sama -> tetap tersimpan di ruang data B, tidak mengubah data A.
    await ctx.app.inject({
      method: 'POST',
      url: '/api/sync',
      headers: withSession(b),
      payload: {
        mutations: [
          { id: 'b-account-1', collection: 'accounts', entityId: ACCOUNT.id, op: 'upsert', data: { ...ACCOUNT, name: 'Gudang B' } },
        ],
      },
    });
    const aView = await ctx.app.inject({ method: 'GET', url: '/api/sync', headers: { cookie: a.cookie } });
    const aSnapshot = aView.json<UserDataSnapshot>();
    expect(aSnapshot.accounts).toHaveLength(1);
    expect(aSnapshot.accounts[0]!.name).toBe('Gudang Utama');

    // B tidak bisa membaca/membatalkan usulan milik A.
    const sub = await ctx.app.inject({
      method: 'POST',
      url: '/api/submissions',
      headers: withSession(a),
      payload: {
        kind: 'baru',
        name: 'Rahasia A',
        type: 'Material',
        stackSize: 10,
        sources: [],
      },
    });
    const subId = sub.json().id as string;
    const peek = await ctx.app.inject({ method: 'GET', url: `/api/submissions/${subId}`, headers: { cookie: b.cookie } });
    expect(peek.statusCode).toBe(404);
    const cancel = await ctx.app.inject({
      method: 'POST',
      url: `/api/submissions/${subId}/cancel`,
      headers: withSession(b),
      payload: {},
    });
    expect(cancel.statusCode).toBe(404);
    expect(bView.json<UserDataSnapshot>().submissions).toEqual([]);
  });

  it('data pengguna (akun, pelanggan, order, alokasi, ledger, target) bertahan di server untuk perangkat lain', async () => {
    ctx = createTestContext();
    const phone = await loginPlayer(ctx, 'hp@example.com', 'Sama', 'phone');
    const laptop = await loginPlayer(ctx, 'hp@example.com', 'Sama', 'desktop');
    const mutations = [
      { id: 'sync-acc', collection: 'accounts', entityId: ACCOUNT.id, op: 'upsert', data: ACCOUNT },
      { id: 'sync-cust', collection: 'customers', entityId: CUSTOMER.id, op: 'upsert', data: CUSTOMER },
      { id: 'sync-order', collection: 'orders', entityId: 'order-1', op: 'upsert', data: makeOrder('order-1') },
      {
        id: 'sync-alloc',
        collection: 'allocations',
        entityId: 'alloc-1',
        op: 'upsert',
        data: {
          id: 'alloc-1',
          orderId: 'order-1',
          accountId: ACCOUNT.id,
          targetUnits: 200,
          createdAt: new Date(T0).toISOString(),
          updatedAt: new Date(T0).toISOString(),
        },
      },
      {
        id: 'sync-ledger',
        collection: 'ledger',
        entityId: 'led-1',
        op: 'upsert',
        data: {
          id: 'led-1',
          createdAt: new Date(T0).toISOString(),
          kind: 'farming',
          itemId: 4026,
          fromAccountId: null,
          toAccountId: ACCOUNT.id,
          orderId: null,
          units: 100,
          sends: 0,
          quotaUsed: 0,
          method: null,
          reversesId: null,
          note: '',
        },
      },
      {
        id: 'sync-target',
        collection: 'stockTargets',
        entityId: 'target-1',
        op: 'upsert',
        data: {
          id: 'target-1',
          itemId: 4026,
          targetUnits: 300,
          note: '',
          createdAt: new Date(T0).toISOString(),
          updatedAt: new Date(T0).toISOString(),
        },
      },
      { id: 'sync-settings', collection: 'settings', entityId: 'settings', op: 'upsert', data: { language: 'en' } },
    ];
    const push = await ctx.app.inject({
      method: 'POST',
      url: '/api/sync',
      headers: withSession(phone),
      payload: { mutations },
    });
    expect(push.json().accepted).toHaveLength(mutations.length);

    const pull = await ctx.app.inject({ method: 'GET', url: '/api/sync', headers: { cookie: laptop.cookie } });
    const snapshot = pull.json<UserDataSnapshot>();
    expect(snapshot.accounts).toHaveLength(1);
    expect(snapshot.customers).toHaveLength(1);
    expect(snapshot.orders[0]).toMatchObject({ id: 'order-1', quantityUnits: 500, version: 1 });
    expect(snapshot.allocations[0]).toMatchObject({ id: 'alloc-1', targetUnits: 200 });
    expect(snapshot.ledger[0]).toMatchObject({ id: 'led-1', units: 100 });
    expect(snapshot.stockTargets[0]).toMatchObject({ id: 'target-1', targetUnits: 300 });
    expect(snapshot.settings).toEqual({ language: 'en' });
    expect(snapshot.gameSettings.giftLimitPerDay).toBe(100);
    expect(snapshot.catalogVersion).toBe(0);
  });

  it('order dengan ukuran stack khusus tersimpan apa adanya dan data tidak valid ditolak 400', async () => {
    ctx = createTestContext();
    const player = await loginPlayer(ctx, 'stack@example.com');
    const ok = await ctx.app.inject({
      method: 'POST',
      url: '/api/sync',
      headers: withSession(player),
      payload: {
        mutations: [
          {
            id: 'stack-order-1',
            collection: 'orders',
            entityId: 'order-stack',
            op: 'upsert',
            data: makeOrder('order-stack', { stackSize: 99 }),
          },
        ],
      },
    });
    expect(ok.json().data.orders[0]).toMatchObject({ id: 'order-stack', stackSize: 99, quantityUnits: 500 });
    const bad = await ctx.app.inject({
      method: 'POST',
      url: '/api/sync',
      headers: withSession(player),
      payload: {
        mutations: [
          { id: 'bad-order-1', collection: 'orders', entityId: 'order-bad', op: 'upsert', data: makeOrder('order-bad', { quantityUnits: -5 }) },
        ],
      },
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('INVALID_SYNC_DATA');
  });
});
