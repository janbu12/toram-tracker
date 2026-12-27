import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  AdminAnnouncementsResponse,
  AdminAuditResponse,
  AdminItemHistoryResponse,
  AdminItemsResponse,
  AdminUsersResponse,
  AuthConfigResponse,
  GameSettings,
} from '@toram/core';
import { importSeedItems } from '../src/seed.js';
import {
  ADMIN_EMAIL,
  T0,
  createTestContext,
  loginAdmin,
  loginPlayer,
  submitProposal,
  withSession,
} from './helpers.js';
import type { Session, TestContext } from './helpers.js';

const SEED = [
  {
    id: 4026,
    nexusId: 4026,
    name: 'Book of Dancer',
    nameId: 'Buku Penari',
    type: 'Book',
    processMaterial: null,
    processPoint: null,
    sellPrice: 100,
    stackSize: 10,
    sources: [],
  },
  {
    id: 3200,
    nexusId: 3200,
    name: 'Mysterious Slate',
    nameId: null,
    type: 'Material',
    processMaterial: null,
    processPoint: null,
    sellPrice: 5,
    stackSize: null,
    sources: [],
  },
];

let ctx: TestContext;
let admin: Session;

beforeEach(async () => {
  ctx = createTestContext();
  await importSeedItems(ctx.db, SEED, new Date(T0).toISOString());
  admin = await loginAdmin(ctx);
});

afterEach(async () => {
  await ctx.close();
});

describe('pengelolaan database item oleh admin', () => {
  it('pencarian admin mencocokkan nama Inggris dan Indonesia, termasuk item nonaktif', async () => {
    const byEn = await ctx.app.inject({ method: 'GET', url: '/api/admin/items?q=Dancer', headers: { cookie: admin.cookie } });
    expect(byEn.statusCode).toBe(200);
    const list = byEn.json<AdminItemsResponse>();
    expect(list.total).toBe(1);
    expect(list.items[0]).toMatchObject({ id: 4026, name: 'Book of Dancer', nameId: 'Buku Penari' });

    const byId = await ctx.app.inject({ method: 'GET', url: '/api/admin/items?q=penari', headers: { cookie: admin.cookie } });
    expect(byId.json<AdminItemsResponse>().items.map((i) => i.id)).toEqual([4026]);

    const all = await ctx.app.inject({ method: 'GET', url: '/api/admin/items', headers: { cookie: admin.cookie } });
    expect(all.json<AdminItemsResponse>().total).toBe(2);
  });

  it('admin dapat menambah, mengedit, dan menonaktifkan item; item tidak pernah dihapus', async () => {
    const create = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/items',
      headers: withSession(admin),
      payload: {
        name: 'Admin Blade',
        nameId: 'Bilah Admin',
        type: 'Sword',
        stackSize: 1,
        processMaterial: null,
        processPoint: null,
        sellPrice: 500,
        sources: [{ monster: 'Boss', level: 150, map: 'Peta' }],
      },
    });
    expect(create.statusCode).toBe(201);
    const item = create.json().item;
    expect(item).toMatchObject({ name: 'Admin Blade', nameId: 'Bilah Admin', origin: 'community', active: true });
    expect(item.id).toBeGreaterThanOrEqual(3_000_001);

    const edit = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/admin/items/${item.id}`,
      headers: withSession(admin),
      payload: { nameId: 'Bilah Admin Revisi', stackSize: 5 },
    });
    expect(edit.statusCode).toBe(200);
    expect(edit.json().item).toMatchObject({ nameId: 'Bilah Admin Revisi', stackSize: 5, version: item.version + 1 });

    const deactivate = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/admin/items/${item.id}`,
      headers: withSession(admin),
      payload: { active: false },
    });
    expect(deactivate.statusCode).toBe(200);
    expect(deactivate.json().item.active).toBe(false);

    // Tetap ada di database (tidak dihapus) dan muncul di filter nonaktif.
    const inactive = await ctx.app.inject({
      method: 'GET',
      url: '/api/admin/items?onlyInactive=1',
      headers: { cookie: admin.cookie },
    });
    expect(inactive.json<AdminItemsResponse>().items.map((i) => i.id)).toContain(item.id);

    // Item nonaktif tidak muncul di katalog publik (since=0 memuat semua versi, tapi nonaktif ditandai).
    const cat = await ctx.app.inject({ method: 'GET', url: '/api/catalog' });
    const found = cat.json().items.find((i: { id: number }) => i.id === item.id);
    expect(found?.active).toBe(false);

    const history = await ctx.app.inject({
      method: 'GET',
      url: `/api/admin/items/${item.id}/history`,
      headers: { cookie: admin.cookie },
    });
    const sources = history.json<AdminItemHistoryResponse>().history.map((h) => h.source);
    expect(sources).toEqual(['admin_deactivate', 'admin_edit', 'admin_create']);
  });

  it('mengedit item seed menandai edited_by_admin sehingga impor ulang tidak menimpanya', async () => {
    const edit = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/admin/items/3200',
      headers: withSession(admin),
      payload: { stackSize: 99, processMaterial: 'Pabrik', processPoint: 7 },
    });
    expect(edit.statusCode).toBe(200);
    expect(edit.json().item).toMatchObject({ id: 3200, stackSize: 99, processMaterial: 'Pabrik', processPoint: 7 });

    const changed = SEED.map((i) => (i.id === 3200 ? { ...i, stackSize: 1, processMaterial: 'Timpa' } : i));
    const preview = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/items/import/preview',
      headers: withSession(admin),
      payload: { items: changed },
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().updated).toBe(0);

    const commit = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/items/import/commit',
      headers: withSession(admin),
      payload: { items: changed },
    });
    expect(commit.statusCode).toBe(200);
    expect(commit.json()).toMatchObject({ inserted: 0, updated: 0 });
    const check = await ctx.app.inject({ method: 'GET', url: '/api/admin/items?q=Mysterious', headers: { cookie: admin.cookie } });
    expect(check.json<AdminItemsResponse>().items[0]).toMatchObject({ stackSize: 99, processMaterial: 'Pabrik' });
  });

  it('impor ulang via API memperbarui item seed yang berubah tanpa menyentuh yang lain', async () => {
    const changed = SEED.map((i) => (i.id === 3200 ? { ...i, name: 'Mysterious Slate+', stackSize: 20 } : i));
    const preview = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/items/import/preview',
      headers: withSession(admin),
      payload: { items: changed },
    });
    expect(preview.json()).toMatchObject({ inserted: 0, updated: 1 });
    const commit = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/items/import/commit',
      headers: withSession(admin),
      payload: { items: changed },
    });
    expect(commit.json()).toMatchObject({ inserted: 0, updated: 1 });
    const check = await ctx.app.inject({ method: 'GET', url: '/api/admin/items?q=Mysterious', headers: { cookie: admin.cookie } });
    expect(check.json<AdminItemsResponse>().items[0]).toMatchObject({ name: 'Mysterious Slate+', stackSize: 20 });
  });

  it('item seed dengan stack size otomatis terisi untuk order baru (nilai item tersedia di katalog publik)', async () => {
    const cat = await ctx.app.inject({ method: 'GET', url: '/api/catalog' });
    const book = cat.json().items.find((i: { id: number }) => i.id === 4026);
    expect(book.stackSize).toBe(10);
    const slate = cat.json().items.find((i: { id: number }) => i.id === 3200);
    expect(slate.stackSize).toBeNull();
  });
});

describe('pengaturan game & pengumuman', () => {
  it('pengaturan game default sesuai PRD dan bisa diubah admin (tercatat di audit)', async () => {
    const initial = await ctx.app.inject({ method: 'GET', url: '/api/admin/settings', headers: { cookie: admin.cookie } });
    expect(initial.statusCode).toBe(200);
    expect(initial.json().gameSettings).toMatchObject({
      giftLimitPerDay: 100,
      giftResetTime: '03:00',
      tradeMaxStacksPerTrade: 4,
      submissionLimitPerDay: 5,
    });

    const put = await ctx.app.inject({
      method: 'PUT',
      url: '/api/admin/settings',
      headers: withSession(admin),
      payload: { giftLimitPerDay: 150, tradeMaxStacksPerTrade: 5, submissionLimitPerDay: 3 },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json().gameSettings).toMatchObject({
      giftLimitPerDay: 150,
      tradeMaxStacksPerTrade: 5,
      submissionLimitPerDay: 3,
      giftResetTime: '03:00',
    });
    expect(put.json().gameSettings.updatedAt).toBeDefined();

    const invalid = await ctx.app.inject({
      method: 'PUT',
      url: '/api/admin/settings',
      headers: withSession(admin),
      payload: { giftLimitPerDay: 0 },
    });
    expect(invalid.statusCode).toBe(400);

    // Pemain melihat pengaturan terbaru lewat config publik & snapshot sync.
    const config = await ctx.app.inject({ method: 'GET', url: '/api/auth/config' });
    expect(config.json<AuthConfigResponse>().gameSettings.giftLimitPerDay).toBe(150);

    const audit = await ctx.app.inject({ method: 'GET', url: '/api/admin/audit', headers: { cookie: admin.cookie } });
    expect(audit.json<AdminAuditResponse>().logs.some((l) => l.action === 'settings.update')).toBe(true);
  });

  it('pengumuman: buat, tampilkan ke publik, nonaktifkan, kedaluwarsa, hapus', async () => {
    const created = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/announcements',
      headers: withSession(admin),
      payload: { message: 'Maintenance pukul 22.00 WIB', expiresAt: new Date(T0 + 60 * 60 * 1000).toISOString() },
    });
    expect(created.statusCode).toBe(201);
    const announcement = created.json().announcement;
    expect(announcement).toMatchObject({ message: 'Maintenance pukul 22.00 WIB', active: true, createdBy: ADMIN_EMAIL });

    // Tampil di config publik.
    let config = await ctx.app.inject({ method: 'GET', url: '/api/auth/config' });
    expect(config.json<AuthConfigResponse>().announcements.map((a) => a.id)).toEqual([announcement.id]);

    // Setelah kedaluwarsa tidak tampil di publik tetapi tetap di daftar admin.
    ctx.advance(2 * 60 * 60 * 1000);
    admin = await loginAdmin(ctx);
    config = await ctx.app.inject({ method: 'GET', url: '/api/auth/config' });
    expect(config.json<AuthConfigResponse>().announcements).toEqual([]);
    const all = await ctx.app.inject({ method: 'GET', url: '/api/admin/announcements', headers: { cookie: admin.cookie } });
    expect(all.json<AdminAnnouncementsResponse>().announcements).toHaveLength(1);

    // Nonaktifkan lalu hapus.
    const second = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/announcements',
      headers: withSession(admin),
      payload: { message: 'Pengumuman kedua' },
    });
    const id = second.json().announcement.id;
    const patch = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/admin/announcements/${id}`,
      headers: withSession(admin),
      payload: { active: false },
    });
    expect(patch.json().announcement.active).toBe(false);
    const del = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/admin/announcements/${id}`,
      headers: withSession(admin),
    });
    expect(del.statusCode).toBe(200);
    const allAfter = await ctx.app.inject({ method: 'GET', url: '/api/admin/announcements', headers: { cookie: admin.cookie } });
    expect(allAfter.json<AdminAnnouncementsResponse>().announcements.map((a) => a.id)).not.toContain(id);
  });
});

describe('pengguna, audit & cadangan admin', () => {
  it('daftar pengguna hanya memuat nama, email, perangkat, dan waktu aktif (tanpa data pribadi lain)', async () => {
    const player = await loginPlayer(ctx, 'pemain@example.com', 'Pemain Biasa', 'mobile');
    const res = await ctx.app.inject({ method: 'GET', url: '/api/admin/users', headers: { cookie: admin.cookie } });
    expect(res.statusCode).toBe(200);
    const data = res.json<AdminUsersResponse>();
    const user = data.users.find((u) => u.id === player.user.id)!;
    expect(user).toMatchObject({ email: 'pemain@example.com', name: 'Pemain Biasa', deviceType: 'mobile' });
    expect(user.lastActiveAt).not.toBeNull();
    expect(user).not.toHaveProperty('googleSub');
    expect(user).not.toHaveProperty('password');
  });

  it('dashboard merangkum pengguna, antrean usulan, item, dan pengumuman', async () => {
    await loginPlayer(ctx, 'p1@example.com');
    const player = await loginPlayer(ctx, 'p2@example.com');
    await submitProposal(ctx, player, { name: 'Usulan Baru 1' });
    await submitProposal(ctx, player, { kind: 'perubahan', itemId: 3200, name: 'Mysterious Slate', type: 'Material', stackSize: 5 });
    const res = await ctx.app.inject({ method: 'GET', url: '/api/admin/dashboard', headers: { cookie: admin.cookie } });
    expect(res.statusCode).toBe(200);
    const dash = res.json();
    expect(dash.users).toMatchObject({ total: 3, admins: 1, blocked: 0, activeNow: 3 });
    expect(dash.submissions).toMatchObject({ pending: 2, pendingNew: 1, pendingChange: 1 });
    expect(dash.items).toMatchObject({ total: 2, withoutStack: 1, inactive: 0 });
  });

  it('log audit mencatat aksi admin dan pengguna', async () => {
    await ctx.app.inject({
      method: 'PATCH',
      url: '/api/admin/items/3200',
      headers: withSession(admin),
      payload: { sellPrice: 12 },
    });
    const res = await ctx.app.inject({ method: 'GET', url: '/api/admin/audit?limit=10', headers: { cookie: admin.cookie } });
    const body = res.json<AdminAuditResponse>();
    expect(body.total).toBeGreaterThan(0);
    const entry = body.logs.find((l) => l.action === 'item.update')!;
    expect(entry).toMatchObject({ actorEmail: ADMIN_EMAIL, objectType: 'item', objectId: '3200' });
    expect(JSON.parse(entry.oldValue!)).toMatchObject({ sellPrice: 5 });
    expect(JSON.parse(entry.newValue!)).toMatchObject({ sellPrice: 12 });
  });

  it('cadangan admin dapat diunduh sebagai JSON lengkap', async () => {
    const player = await loginPlayer(ctx, 'backup@example.com');
    await submitProposal(ctx, player, { name: 'Untuk Cadangan' });
    const res = await ctx.app.inject({ method: 'GET', url: '/api/admin/backup', headers: { cookie: admin.cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toContain('attachment');
    const backup = res.json();
    expect(backup.format).toBe('toram-tracker-admin-backup');
    expect(backup.items).toHaveLength(2);
    expect(backup.users).toHaveLength(2);
    expect(backup.submissions).toHaveLength(1);
    expect(backup.gameSettings.giftLimitPerDay).toBe(100);
    expect(Array.isArray(backup.auditLogs)).toBe(true);
  });

  it('statistik ketersediaan data game tersedia di endpoint admin', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/admin/game-data', headers: { cookie: admin.cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ monsters: 0, maps: 0, details: 0, referenceKeys: 0 });
  });

  it('pengaturan game dikembalikan ke pemain sebagai GameSettings saat sync', async () => {
    const player = await loginPlayer(ctx, 'gameset@example.com');
    const snapshot = (await ctx.app.inject({ method: 'GET', url: '/api/sync', headers: { cookie: player.cookie } })).json();
    const gameSettings: GameSettings = snapshot.gameSettings;
    expect(gameSettings.giftLimitPerDay).toBe(100);
    expect(gameSettings.submissionLimitPerDay).toBe(5);
  });
});
