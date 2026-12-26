import { test, expect, type Page } from '@playwright/test';

/** 1x1 PNG valid untuk uji unggah bukti. */
const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

/** Buka halaman aplikasi dan tunggu inisialisasi offline-first selesai. */
async function openApp(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  await page.waitForSelector('[data-testid="app-loading"]', { state: 'detached', timeout: 15000 });
}

test.describe('Alur Penerimaan MVP', () => {
  test('akun farming + gudang, pelanggan, pesanan 500 stk, catat farming, kirim gift 100 stk -> sisa 400 stk', async ({
    page,
  }) => {
    await openApp(page, '/');

    /* 1. Akun farming dengan 30-Day Ticket aktif */
    await openApp(page, '/accounts');
    await page.click('[data-testid="new-account"]');
    await page.fill('[data-testid="account-name"]', 'FarmerA');
    await page.click('[data-testid="account-role-farming"]');
    await page.click('button:has-text("Aktif 30 hari dari sekarang")');
    await page.click('[data-testid="account-submit"]');
    await expect(page.locator('[data-testid="account-card"]')).toHaveCount(1);

    /* 2. Akun gudang */
    await page.click('[data-testid="new-account"]');
    await page.fill('[data-testid="account-name"]', 'GudangA');
    await page.click('[data-testid="account-role-gudang"]');
    await page.click('[data-testid="account-submit"]');
    await expect(page.locator('[data-testid="account-card"]')).toHaveCount(2);

    /* 3. Pelanggan */
    await openApp(page, '/customers');
    await page.click('[data-testid="new-customer"]');
    await page.fill('[data-testid="customer-name"]', 'Pelanggan Test');
    await page.click('[data-testid="customer-submit"]');
    await expect(page.locator('[data-testid="customer-card"]')).toHaveCount(1);

    /* 4. Pesanan 500 stk */
    await openApp(page, '/');
    await page.click('[data-testid="home-new-order"]');
    await page.waitForSelector('[data-testid="order-modal"]', { state: 'attached' });
    await page.selectOption('[data-testid="order-customer"]', { label: 'Pelanggan Test' });

    // ItemPicker bersifat inline: cari item, pilih opsi pertama.
    await page.fill('[data-testid="order-item-search"]', 'Akaku Flower');
    await page.locator('[data-testid="order-item-option"]').first().click();
    await expect(page.locator('[data-testid="order-item-selected"]')).toContainText('Akaku Flower');

    // Item seed belum punya ukuran stack; isi dulu sebelum jumlah pesanan bisa diisi.
    await page.fill('[data-testid="stack-input"]', '99');
    await page.click('[data-testid="stack-save"]');
    await expect(page.locator('[data-testid="stack-editor"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="order-qty"]')).toBeEnabled();

    await page.fill('[data-testid="order-qty"]', '500');
    await page.fill('[data-testid="order-price"]', '1000000');
    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + 3);
    await page.fill('[data-testid="order-due"]', dueDate.toISOString().slice(0, 10));
    await page.click('[data-testid="order-method-gift"]');
    await page.click('[data-testid="order-submit"]');

    await page.waitForSelector('[data-testid="order-detail"]', { state: 'attached', timeout: 15000 });
    await expect(page.locator('[data-testid="order-stat-ordered"]')).toContainText('500 stk');
    await expect(page.locator('[data-testid="order-stat-remaining"]')).toContainText('500 stk');

    /* 5. Catat farming 500 stk (tertaut ke pesanan ini) */
    await page.click('[data-testid="order-farm"]');
    await page.waitForSelector('[data-testid="farming-modal"]', { state: 'attached' });
    await page.selectOption('[data-testid="farming-account"]', { index: 1 });
    await expect(page.locator('[data-testid="farming-item-selected"]')).toContainText('Akaku Flower');
    await page.fill('[data-testid="farming-qty"]', '500');
    await page.click('[data-testid="farming-submit"]');
    await page.waitForSelector('[data-testid="farming-modal"]', { state: 'detached' });

    // Stok siap kirim dari FarmerA muncul dan bisa dipakai untuk pesanan ini.
    const availability = page.locator('[data-testid="order-availability-row"]');
    await expect(availability).toHaveCount(1);
    await expect(availability.first()).toContainText('FarmerA');
    await expect(availability.first()).toContainText('500 stk');

    /* 6. Kirim 100 stk lewat gift -> sisa pesanan menjadi 400 stk */
    await page.click('[data-testid="order-deliver"]');
    await page.waitForSelector('[data-testid="delivery-modal"]', { state: 'attached' });
    await expect(page.locator('[data-testid="delivery-account"]')).not.toHaveValue('');
    await page.fill('[data-testid="delivery-qty"]', '100');
    await page.click('[data-testid="delivery-submit"]');
    await page.waitForSelector('[data-testid="delivery-modal"]', { state: 'detached' });

    await expect(page.locator('[data-testid="order-stat-delivered"]')).toContainText('100 stk');
    await expect(page.locator('[data-testid="order-stat-remaining"]')).toContainText('400 stk');
    await expect(availability.first()).toContainText('400 stk');
  });
});

test.describe('Usulan Item Komunitas', () => {
  test('tamu mengusulkan item baru dengan captcha + bukti, status menunggu dan bisa dipakai sebagai item pribadi', async ({
    page,
  }) => {
    const itemName = `Batu Naga Uji ${Date.now()}`;

    await openApp(page, '/items');
    await page.waitForSelector('[data-testid="item-search-page"]', { state: 'attached' });

    await page.click('[data-testid="new-submission"]');
    await page.waitForSelector('[data-testid="submission-modal"]', { state: 'attached' });

    await page.fill('[data-testid="item-field-name"]', itemName);
    await page.fill('[data-testid="item-field-type"]', 'Material');
    await page.fill('[data-testid="item-field-stack"]', '50');

    await page.click('[data-testid="item-field-add-source"]');
    await page.fill('[data-testid="item-field-source-monster-0"]', 'Zaldo');
    await page.fill('[data-testid="item-field-source-level-0"]', '10');
    await page.fill('[data-testid="item-field-source-map-0"]', 'Sofya City');

    /* Captcha dimuat otomatis saat modal dibuka; baca soalnya dari SVG data URL. */
    const captchaImg = page.locator('[data-testid="captcha-image"]');
    await captchaImg.waitFor({ state: 'visible', timeout: 10000 });
    const src = await captchaImg.getAttribute('src');
    if (!src || !src.includes(',')) throw new Error('Captcha image has no data URL');
    const svg = Buffer.from(src.slice(src.indexOf(',') + 1), 'base64').toString('utf8');
    const textMatch = svg.match(/<text[^>]*>([^<]*)<\/text>/);
    if (!textMatch) throw new Error(`Captcha text not found in SVG: ${svg.slice(0, 200)}`);
    const expr = textMatch[1] ?? '';
    const parts = expr.match(/(\d+)\s*([+\-x])\s*(\d+)/);
    if (!parts) throw new Error(`Captcha expression not parsed: ${expr}`);
    const a = Number(parts[1]);
    const b = Number(parts[3]);
    const answer = parts[2] === '+' ? a + b : parts[2] === '-' ? a - b : a * b;
    await page.fill('[data-testid="captcha-answer"]', String(answer));

    /* Unggah gambar bukti PNG. */
    await page.setInputFiles('[data-testid="submission-proof-file"]', {
      name: 'bukti.png',
      mimeType: 'image/png',
      buffer: Buffer.from(PNG_1X1_BASE64, 'base64'),
    });
    await page.waitForSelector('[data-testid="proof-preview"]', { state: 'attached' });
    await expect(page.locator('[data-testid="proof-preview"]')).toContainText('bukti.png');

    await page.click('[data-testid="submission-submit"]');
    await page.waitForSelector('[data-testid="submission-modal"]', { state: 'detached', timeout: 15000 });

    /* Usulan tersimpan sebagai menunggu review dan item pribadi bisa dicari. */
    const submissionRow = page.locator('[data-testid="my-submission"]').filter({ hasText: itemName });
    await expect(submissionRow).toHaveAttribute('data-status', 'menunggu');
    await expect(submissionRow).toContainText('Menunggu review');

    await submissionRow.locator('[data-testid^="my-submission-search-"]').click();
    const privateRow = page.locator('[data-testid="item-row"]').filter({ hasText: itemName }).first();
    await expect(privateRow).toBeVisible();
    await expect(privateRow).toContainText('Pribadi');
  });
});

test.describe('Autentikasi Admin', () => {
  test('login admin menampilkan badge, mutation guard 401/403, dan logout mengakhiri sesi', async ({ page }) => {
    const base = 'http://127.0.0.1:8787';

    // Tanpa sesi: endpoint admin dilindungi (401).
    const unauth = await page.request.get(`${base}/api/admin/submissions?status=menunggu`);
    expect(unauth.status()).toBe(401);

    await openApp(page, '/admin');
    await page.waitForSelector('[data-testid="admin-login-card"]', { state: 'attached', timeout: 15000 });
    await page.fill('[data-testid="admin-login-username"]', 'admin');
    await page.fill('[data-testid="admin-login-password"]', 'admin12345');
    await page.click('[data-testid="admin-login-submit"]');

    const badge = page.locator('[data-testid="admin-username-badge"]');
    await expect(badge).toBeVisible({ timeout: 15000 });
    await expect(badge).toContainText('admin');
    await expect(page.locator('[data-testid="admin-tab-submissions"]')).toBeVisible();

    // Mutasi admin tanpa token CSRF ditolak (403).
    const noCsrf = await page.request.post(
      `${base}/api/admin/submissions/00000000-0000-4000-8000-000000000000/approve`,
      { data: {} },
    );
    expect(noCsrf.status()).toBe(403);

    // Logout mengakhiri sesi dan mengembalikan form login.
    await page.click('[data-testid="admin-logout"]');
    await expect(page.locator('[data-testid="admin-login-card"]')).toBeVisible();
    await expect(badge).toHaveCount(0);

    const afterLogout = await page.request.get(`${base}/api/admin/submissions?status=menunggu`);
    expect(afterLogout.status()).toBe(401);
  });
});
