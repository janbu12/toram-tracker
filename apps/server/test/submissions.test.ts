import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  AdminSubmissionsResponse,
  CatalogResponse,
  ItemSubmission,
  SubmissionCreatedResponse,
} from '@toram/core';
import { importSeedItems } from '../src/seed.js';
import {
  T0,
  TINY_PNG_DATA_URL,
  baseSubmission,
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
    sources: [{ monster: 'Bone Dragoon', level: 80, map: 'Hora Diomedea' }],
  },
  {
    id: 3200,
    nexusId: 3200,
    name: 'Mysterious Slate',
    nameId: 'Batu Tulis Misterius',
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
let player: Session;

beforeEach(async () => {
  ctx = createTestContext();
  await importSeedItems(ctx.db, SEED, new Date(T0).toISOString());
  admin = await loginAdmin(ctx);
  player = await loginPlayer(ctx, 'pengusul@example.com', 'Pengusul');
});

afterEach(async () => {
  await ctx.close();
});

async function approve(id: string, payload: Record<string, unknown> = {}, session: Session = admin) {
  return ctx.app.inject({
    method: 'POST',
    url: `/api/admin/submissions/${id}/approve`,
    headers: withSession(session),
    payload,
  });
}

describe('pengajuan usulan item (pemain)', () => {
  it('tamu (belum login) tidak bisa mengajukan usulan; login wajib', async () => {
    const res = await submitProposal(ctx, null, { name: 'Item Tamu' });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHORIZED');
  });

  it('akun admin tetap bisa memakai akun pemain tetapi tidak bisa mengirim usulan item', async () => {
    const res = await submitProposal(ctx, admin, { name: 'Usulan Admin' });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('ADMIN_CANNOT_SUBMIT');
  });

  it('mengajukan item baru: status menunggu, belum masuk database item', async () => {
    const res = await submitProposal(ctx, player, { name: 'Spina Kristal Uji' });
    expect(res.statusCode).toBe(201);
    const body = res.json<SubmissionCreatedResponse & { warnings: string[] }>();
    expect(body.status).toBe('menunggu');
    expect(typeof body.id).toBe('string');
    expect(Array.isArray(body.warnings)).toBe(true);

    // Belum muncul di katalog publik.
    const catalog = await ctx.app.inject({ method: 'GET', url: '/api/catalog' });
    expect(catalog.json<CatalogResponse>().items.map((i) => i.name).sort()).toEqual(['Book of Dancer', 'Mysterious Slate']);

    const mine = await ctx.app.inject({ method: 'GET', url: '/api/submissions/mine', headers: { cookie: player.cookie } });
    expect(mine.json().submissions).toHaveLength(1);
    const submission = mine.json().submissions[0] as ItemSubmission;
    expect(submission).toMatchObject({
      kind: 'baru',
      status: 'menunggu',
      proposerName: 'Pengusul',
      proposerEmail: 'pengusul@example.com',
      itemId: null,
      stale: false,
    });
    expect(submission.proposed).toMatchObject({
      name: 'Spina Kristal Uji',
      type: 'Material',
      stackSize: 99,
      sources: [{ monster: 'Boss Uji', level: 120, map: 'Reruntuhan Uji' }],
    });
  });

  it('validasi field: nama wajib, tipe wajib, stack bilangan bulat positif', async () => {
    const noName = await submitProposal(ctx, player, { name: '   ' });
    expect(noName.statusCode).toBe(400);
    expect(noName.json().error.code).toBe('VALIDATION_ERROR');
    const badStack = await submitProposal(ctx, player, { stackSize: 0 });
    expect(badStack.statusCode).toBe(400);
    const noType = await submitProposal(ctx, player, { type: '' });
    expect(noType.statusCode).toBe(400);
  });

  it('memberi peringatan bila nama mirip item yang sudah ada (nama Inggris atau Indonesia)', async () => {
    const res = await submitProposal(ctx, player, { name: 'Book of Dancers', nameId: 'Buku Penari' });
    expect(res.statusCode).toBe(201);
    const warnings = res.json<SubmissionCreatedResponse>().warnings;
    expect(warnings.join(' ')).toContain('Buku Penari');
  });

  it('memberi peringatan bila ada usulan baru dengan nama sama yang masih menunggu', async () => {
    await submitProposal(ctx, player, { name: 'Item Ganda', nameId: null });
    const other = await loginPlayer(ctx, 'lain@example.com', 'Lain');
    const res = await submitProposal(ctx, other, { name: 'item ganda', nameId: null });
    expect(res.json<SubmissionCreatedResponse>().warnings.join(' ')).toContain('masih menunggu');
  });

  it('batas usulan harian default 5 per pengguna per hari (WIB) dan dapat diatur admin', async () => {
    for (let i = 0; i < 5; i += 1) {
      const res = await submitProposal(ctx, player, { name: `Item Harian ${i}` });
      expect(res.statusCode).toBe(201);
    }
    const sixth = await submitProposal(ctx, player, { name: 'Item Harian 6' });
    expect(sixth.statusCode).toBe(429);
    expect(sixth.json().error.code).toBe('SUBMISSION_LIMIT_REACHED');

    // Pengguna lain tetap bisa.
    const other = await loginPlayer(ctx, 'lain2@example.com', 'Lain');
    expect((await submitProposal(ctx, other, { name: 'Item Lain' })).statusCode).toBe(201);

    // Admin menaikkan batas -> pengguna pertama bisa lagi.
    const put = await ctx.app.inject({
      method: 'PUT',
      url: '/api/admin/settings',
      headers: withSession(admin),
      payload: { submissionLimitPerDay: 10 },
    });
    expect(put.statusCode).toBe(200);
    expect((await submitProposal(ctx, player, { name: 'Item Harian 6' })).statusCode).toBe(201);

    // Lewat tengah malam WIB (17:00 UTC) kuota harian pulih.
    ctx.setNow(T0 + 24 * 60 * 60 * 1000);
    admin = await loginAdmin(ctx);
    expect((await submitProposal(ctx, player, { name: 'Item Besok' })).statusCode).toBe(201);
  });

  it('pengusul dapat membatalkan usulan yang masih menunggu', async () => {
    const created = await submitProposal(ctx, player, { name: 'Akan Dibatalkan' });
    const id = created.json<SubmissionCreatedResponse>().id;
    const cancel = await ctx.app.inject({
      method: 'POST',
      url: `/api/submissions/${id}/cancel`,
      headers: withSession(player),
      payload: {},
    });
    expect(cancel.statusCode).toBe(200);
    expect(cancel.json()).toMatchObject({ id, status: 'dibatalkan' });

    const again = await ctx.app.inject({
      method: 'POST',
      url: `/api/submissions/${id}/cancel`,
      headers: withSession(player),
      payload: {},
    });
    expect(again.statusCode).toBe(409);
  });

  it('pengguna lain tidak bisa melihat atau membatalkan usulan milik orang lain', async () => {
    const created = await submitProposal(ctx, player, { name: 'Milik Pengusul' });
    const id = created.json<SubmissionCreatedResponse>().id;
    const other = await loginPlayer(ctx, 'oranglain@example.com');
    const view = await ctx.app.inject({ method: 'GET', url: `/api/submissions/${id}`, headers: { cookie: other.cookie } });
    expect(view.statusCode).toBe(404);
    const cancel = await ctx.app.inject({
      method: 'POST',
      url: `/api/submissions/${id}/cancel`,
      headers: withSession(other),
      payload: {},
    });
    expect(cancel.statusCode).toBe(404);
  });

  it('menyimpan bukti gambar yang valid dan menolak gambar rusak', async () => {
    const ok = await submitProposal(ctx, player, { name: 'Dengan Bukti', proofImage: TINY_PNG_DATA_URL });
    expect(ok.statusCode).toBe(201);
    const mine = await ctx.app.inject({ method: 'GET', url: '/api/submissions/mine', headers: { cookie: player.cookie } });
    const submission = mine.json().submissions[0] as ItemSubmission;
    expect(submission.proofImageUrl).toMatch(/^\/api\/uploads\/.+\.png$/);
    const file = await ctx.app.inject({ method: 'GET', url: submission.proofImageUrl! });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('image/png');

    const bad = await submitProposal(ctx, player, { name: 'Bukti Palsu', proofImage: 'data:image/png;base64,AAAA' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('INVALID_PROOF_IMAGE');

    const badUrl = await submitProposal(ctx, player, { name: 'Bukti URL', proofUrl: 'javascript:alert(1)' });
    expect(badUrl.statusCode).toBe(400);
  });

  it('usulan perubahan butuh itemId dan menyimpan snapshot item lama', async () => {
    const missing = await submitProposal(ctx, player, { kind: 'perubahan', name: 'Book of Dancer' });
    expect(missing.statusCode).toBe(400);
    const notFound = await submitProposal(ctx, player, { kind: 'perubahan', itemId: 999999, name: 'Item X' });
    expect(notFound.statusCode).toBe(404);

    const created = await submitProposal(ctx, player, {
      kind: 'perubahan',
      itemId: 3200,
      name: 'Mysterious Slate',
      nameId: 'Batu Tulis Misterius',
      type: 'Material',
      stackSize: 50,
      sellPrice: 5,
      sources: [{ monster: 'Monster Baru', level: 50, map: 'Peta Baru' }],
    });
    expect(created.statusCode).toBe(201);
    const id = created.json<SubmissionCreatedResponse>().id;
    const mine = await ctx.app.inject({ method: 'GET', url: '/api/submissions/mine', headers: { cookie: player.cookie } });
    const submission = (mine.json().submissions as ItemSubmission[]).find((s) => s.id === id)!;
    expect(submission.kind).toBe('perubahan');
    expect(submission.itemId).toBe(3200);
    expect(submission.baseSnapshot).toMatchObject({ stackSize: null, sources: [] });
    expect(submission.baseItemVersion).toBeGreaterThan(0);
    expect(submission.proposed.stackSize).toBe(50);
    expect(submission.stale).toBe(false);
  });

  it('usulan perubahan tanpa mengubah nilai apa pun tetap diterima dengan peringatan', async () => {
    const res = await submitProposal(ctx, player, {
      kind: 'perubahan',
      itemId: 4026,
      name: 'Book of Dancer',
      nameId: 'Buku Penari',
      type: 'Book',
      stackSize: 10,
      sellPrice: 100,
      sources: [{ monster: 'Bone Dragoon', level: 80, map: 'Hora Diomedea' }],
    });
    expect(res.statusCode).toBe(201);
    expect(res.json<SubmissionCreatedResponse>().warnings.join(' ')).toContain('belum mengubah');
  });
});

describe('review admin atas usulan', () => {
  it('admin melihat antrean dengan jumlah per status', async () => {
    await submitProposal(ctx, player, { name: 'Satu' });
    await submitProposal(ctx, player, { name: 'Dua' });
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/admin/submissions?status=menunggu',
      headers: { cookie: admin.cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<AdminSubmissionsResponse>();
    expect(body.submissions).toHaveLength(2);
    expect(body.counts).toMatchObject({ menunggu: 2, disetujui: 0, ditolak: 0, dibatalkan: 0 });
  });

  it('menyetujui usulan item baru menambah item ke database (id komunitas) & mencatat riwayat + audit', async () => {
    const created = await submitProposal(ctx, player, { name: 'Pedang Komunitas', nameId: 'Sword Komunitas' });
    const id = created.json<SubmissionCreatedResponse>().id;
    const catalogBefore = (await ctx.app.inject({ method: 'GET', url: '/api/catalog' })).json<CatalogResponse>().version;

    const res = await approve(id);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.submission.status).toBe('disetujui');
    expect(body.item).toMatchObject({
      name: 'Pedang Komunitas',
      nameId: 'Sword Komunitas',
      origin: 'community',
      submissionId: id,
      active: true,
    });
    expect(body.item.id).toBeGreaterThanOrEqual(3_000_001);
    expect(body.submission.resultingItemId).toBe(body.item.id);

    // Item baru muncul di katalog publik dan versi katalog naik.
    const catalog = (await ctx.app.inject({ method: 'GET', url: `/api/catalog?since=${catalogBefore}` })).json<CatalogResponse>();
    expect(catalog.version).toBeGreaterThan(catalogBefore);
    expect(catalog.items.map((i) => i.name)).toEqual(['Pedang Komunitas']);

    const history = await ctx.app.inject({ method: 'GET', url: `/api/admin/items/${body.item.id}/history`, headers: { cookie: admin.cookie } });
    expect(history.json().history).toHaveLength(1);
    expect(history.json().history[0]).toMatchObject({ source: 'submission_approved', changedBy: admin.user.email });

    const audit = await ctx.app.inject({ method: 'GET', url: '/api/admin/audit', headers: { cookie: admin.cookie } });
    expect(audit.json().logs.some((l: { action: string }) => l.action === 'submission.approve')).toBe(true);
  });

  it('admin dapat mengoreksi field usulan sebelum menyetujui', async () => {
    const created = await submitProposal(ctx, player, { name: 'Nama Awal', stackSize: 10 });
    const id = created.json<SubmissionCreatedResponse>().id;
    const res = await approve(id, { fields: { name: 'Nama Koreksi', stackSize: 25 } });
    expect(res.statusCode).toBe(200);
    expect(res.json().item).toMatchObject({ name: 'Nama Koreksi', stackSize: 25 });
    expect(res.json().submission.proposed).toMatchObject({ name: 'Nama Koreksi', stackSize: 25 });
  });

  it('menyetujui usulan perubahan mengubah item di database & menaikkan versinya', async () => {
    const created = await submitProposal(ctx, player, {
      kind: 'perubahan',
      itemId: 3200,
      name: 'Mysterious Slate',
      nameId: 'Batu Tulis Misterius',
      type: 'Material',
      stackSize: 99,
      processMaterial: 'Pabrik Sihir',
      processPoint: 15,
      sellPrice: 5,
      sources: [{ monster: 'Monster Baru', level: 50, map: 'Peta Baru' }],
    });
    const id = created.json<SubmissionCreatedResponse>().id;
    const res = await approve(id);
    expect(res.statusCode).toBe(200);
    expect(res.json().item).toMatchObject({
      id: 3200,
      stackSize: 99,
      processMaterial: 'Pabrik Sihir',
      processPoint: 15,
      sources: [{ monster: 'Monster Baru', level: 50, map: 'Peta Baru' }],
    });
    const catalog = (await ctx.app.inject({ method: 'GET', url: '/api/catalog' })).json<CatalogResponse>();
    const slate = catalog.items.find((i) => i.id === 3200)!;
    expect(slate.stackSize).toBe(99);
    expect(slate.version).toBeGreaterThan(1);
  });

  it('menolak usulan wajib dengan alasan dan tidak mengubah database item', async () => {
    const created = await submitProposal(ctx, player, { kind: 'perubahan', itemId: 3200, name: 'Mysterious Slate', type: 'Material', stackSize: 77 });
    const id = created.json<SubmissionCreatedResponse>().id;
    const noReason = await ctx.app.inject({
      method: 'POST',
      url: `/api/admin/submissions/${id}/reject`,
      headers: withSession(admin),
      payload: { reason: '  ' },
    });
    expect(noReason.statusCode).toBe(400);
    const rejected = await ctx.app.inject({
      method: 'POST',
      url: `/api/admin/submissions/${id}/reject`,
      headers: withSession(admin),
      payload: { reason: 'Data tidak sesuai sumber' },
    });
    expect(rejected.statusCode).toBe(200);
    expect(rejected.json().submission).toMatchObject({ status: 'ditolak', rejectionReason: 'Data tidak sesuai sumber' });

    const catalog = (await ctx.app.inject({ method: 'GET', url: '/api/catalog' })).json<CatalogResponse>();
    expect(catalog.items.find((i) => i.id === 3200)?.stackSize).toBeNull();

    // Pengguna melihat alasan penolakan di status usulannya.
    const status = await ctx.app.inject({ method: 'GET', url: `/api/submissions/${id}`, headers: { cookie: player.cookie } });
    expect(status.json()).toMatchObject({ status: 'ditolak', rejectionReason: 'Data tidak sesuai sumber' });

    // Tidak bisa direview dua kali.
    const again = await approve(id);
    expect(again.statusCode).toBe(409);
  });

  it('memperingatkan admin bila item berubah sejak usulan dibuat (409 STALE_ITEM), lalu bisa dipaksa', async () => {
    const created = await submitProposal(ctx, player, {
      kind: 'perubahan',
      itemId: 3200,
      name: 'Mysterious Slate',
      nameId: 'Batu Tulis Misterius',
      type: 'Material',
      stackSize: 40,
      sellPrice: 5,
      sources: [],
    });
    const id = created.json<SubmissionCreatedResponse>().id;

    // Admin mengubah item langsung -> versi item naik.
    const edit = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/admin/items/3200',
      headers: withSession(admin),
      payload: { sellPrice: 9 },
    });
    expect(edit.statusCode).toBe(200);

    const queue = (await ctx.app.inject({ method: 'GET', url: '/api/admin/submissions?status=menunggu', headers: { cookie: admin.cookie } })).json<AdminSubmissionsResponse>();
    const pending = queue.submissions.find((s) => s.id === id)!;
    expect(pending.stale).toBe(true);

    const stale = await approve(id);
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe('STALE_ITEM');
    expect(stale.json().error.details.current.stackSize).toBeNull();

    const forced = await approve(id, { force: true });
    expect(forced.statusCode).toBe(200);
    expect(forced.json().item).toMatchObject({ id: 3200, stackSize: 40, sellPrice: 5 });
  });

  it('admin dapat mengedit isi usulan lewat PATCH sebelum review', async () => {
    const created = await submitProposal(ctx, player, { name: 'Draf Awal' });
    const id = created.json<SubmissionCreatedResponse>().id;
    const patch = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/admin/submissions/${id}`,
      headers: withSession(admin),
      payload: { name: 'Draf Edit Admin', sources: [] },
    });
    expect(patch.statusCode).toBe(200);
    expect(patch.json().submission.proposed).toMatchObject({ name: 'Draf Edit Admin', sources: [] });
  });

  it('usulan yang sudah disetujui/ditolak/dibatalkan tidak bisa disetujui', async () => {
    const created = await submitProposal(ctx, player, { name: 'Sekali Saja' });
    const id = created.json<SubmissionCreatedResponse>().id;
    await ctx.app.inject({ method: 'POST', url: `/api/submissions/${id}/cancel`, headers: withSession(player), payload: {} });
    expect((await approve(id)).statusCode).toBe(409);
  });

  it('pemain tidak bisa mengakses endpoint review admin', async () => {
    const created = await submitProposal(ctx, player, { name: 'Tidak Boleh' });
    const id = created.json<SubmissionCreatedResponse>().id;
    const res = await approve(id, {}, player);
    expect(res.statusCode).toBe(403);
  });

  it('persetujuan usulan mengirim info ke pengusul lewat /api/submissions/mine', async () => {
    const created = await submitProposal(ctx, player, { name: 'Info Hasil' });
    const id = created.json<SubmissionCreatedResponse>().id;
    await approve(id);
    const mine = await ctx.app.inject({ method: 'GET', url: '/api/submissions/mine', headers: { cookie: player.cookie } });
    const submission = (mine.json().submissions as ItemSubmission[]).find((s) => s.id === id)!;
    expect(submission.status).toBe('disetujui');
    expect(submission.resultingItemId).toBeGreaterThanOrEqual(3_000_001);
    expect(submission.reviewedBy).toBe(admin.user.email);
    expect(submission.reviewedAt).not.toBeNull();
  });

  it('semua usulan memakai payload dasar yang valid', () => {
    expect(baseSubmission()).toMatchObject({ kind: 'baru', type: 'Material', stackSize: 99 });
  });
});
