# Toram Tracker — Implementation Summary

> **Status terbaru — 27 Desember 2026:** dokumen ini mempertahankan ringkasan MVP historis di bawah. Implementasi saat ini juga memiliki deployment Vercel dengan Neon Postgres, login Google, aplikasi admin terpisah, dan sistem desain di [`doc/DESIGN.md`](doc/DESIGN.md). Seed katalog/game dan data bisnis pilihan dari Development telah dimasukkan ke Neon Production secara aditif; data Production yang sudah ada dipertahankan dan sesi Development tidak dipindahkan. Rincian konfigurasi dan langkah kerja saat ini ada di [`README.md`](README.md) dan [`doc/PRD_Toram_Tracker_v0.4.md`](doc/PRD_Toram_Tracker_v0.4.md).
>
> Implementasi tema Terminal/Samudra/Violet beserta perbaikan aksesibilitas dialog berada pada branch `feat/devlog-design-system` (commit `abbb81a`); branch telah dipush, PR belum dibuat. Typecheck semua workspace, 34 tes web, build web/admin, dan smoke check browser tema telah lulus.

## Overview

The original MVP summary below reflects the earlier PRD v0.2 implementation snapshot. Its SQLite-era architecture, test counts, and seed totals are historical and are superseded by the current status above and the linked project documentation.

## Final Status

All workspaces are implemented, type-check clean, and all tests pass — including the 3 Playwright E2E suites.

| Workspace | Suite | Tests | Status |
|-----------|-------|-------|--------|
| `@toram/core` | Vitest unit (5 files) | 52 | ✅ Passing |
| `@toram/server` | Vitest unit/integration (3 files) | 28 | ✅ Passing |
| `@toram/web` | Vitest unit (3 files) | 18 | ✅ Passing |
| `@toram/web` | Playwright E2E (3 suites) | 3 | ✅ Passing |
| **Total** | | **101** | ✅ All passing |

Verified commands and exit codes:

- `npm run typecheck` → exit 0 (core, server, web)
- `npm run test -w @toram/core` → 52 passed
- `npm run test -w @toram/server` → 28 passed
- `npm run test -w @toram/web` → 18 passed
- `npm run test:e2e -w @toram/web` → **3 passed** (run twice against the same server/DB to confirm repeatability)
- `npm run build -w @toram/web` → succeeds (19 precache entries, ~2.1 MiB)

## What Was Built

### `@toram/core`
- Domain model and pure logic: accounts, quotas, orders, items, submissions, ledger, allocations, stock targets
- Farming, transfer (total stock unchanged), delivery, correction, suggestion/allocation logic
- Gift quota calculation with reset at 03:00 WIB
- Undo/restore semantics for stock, quota, and order remaining
- Item search/format helpers, validation schemas (Zod), captcha answer contract, backup schema
- Seed item data: 8,490 items from `doc/toram-items.json`; all seed items have `stackSize: null` (stack size is set locally by the user)

### `@toram/server`
- Fastify 5 API with Node's built-in `node:sqlite` (`DatabaseSync`) and `@fastify/cookie`
- Endpoints: `/api/health`, `/api/catalog`, `/api/captcha`, `/api/submissions`, `/api/submissions/:id`, and `/api/admin/*` (session, login, logout, submissions list/patch/approve/reject, items list/patch)
- Admin auth: scrypt password hashing, httpOnly `SameSite=Strict` cookie session, CSRF token check on admin mutations (`401` without session, `403` on missing/wrong CSRF token), login rate limiting
- Captcha: one-time arithmetic challenge stored as a hash, rendered as an SVG data URL
- Submission validation, proof image upload storage (≤ 2 MiB, PNG/JPEG/WebP), per-device/per-IP rate limits
- Static serving of the built PWA (`@fastify/static` with `wildcard: false`; restart server after rebuilding web)

### `@toram/web`
- React 19 + Vite 8 + TypeScript strict, `vite-plugin-pwa` (Workbox service worker), `react-router-dom` v7, Zustand + `idb` (IndexedDB persistence for offline-first use)
- Pages: Home/dashboard, Accounts, Customers, Orders + Order Detail, Items (catalog search, private items, community submissions, "Usulan saya"), Stock Targets, Ledger, Settings/Backup, Admin
- Modals: account, customer, order, farming, transfer, delivery, correction, item detail, private item, community submission
- Item picker is an inline search component (`ItemPicker`) with per-context test IDs (`order-item`, `farming-item`, `transfer-item`, `correction-item`), plus a stack-size editor when an item has no stack size yet
- PWA build output: 19 precache entries, ~2.1 MiB

### Documentation
- `README.md` — setup, scripts, architecture, domain rules, API endpoints, env vars, acceptance flow mapping, test status
- `FINAL_SUMMARY.md` — this file

## E2E Suites (Playwright)

File: `apps/web/e2e/toram-tracker-e2e.test.ts`

1. **Alur Penerimaan MVP** — creates farming account (with "Aktif 30 hari dari sekarang" ticket) and gudang account, creates customer, creates order for 500 stk of "Akaku Flower" (stack editor filled with 99, due date +3 days, gift method), records 500 stk farming linked to the order, delivers 100 stk via gift, and verifies delivered = 100 stk / remaining = 400 stk and available stock = 400 stk.
   - Suggested allocation is applied automatically inside the order form submit handler, so the test does not click a separate "apply suggestion" button.
2. **Usulan Item Komunitas** — guest submits a new item with type/stack and drop source, reads and solves the arithmetic captcha decoded from the SVG data URL (`+`, `-`, `x`), uploads a real PNG via `setInputFiles` with a `Buffer`, submits, verifies status `menunggu` / "Menunggu review", and verifies the pending item appears as a private (`Pribadi`) item via the "Cari item" action.
3. **Autentikasi Admin** — verifies `GET /api/admin/submissions` returns `401` without a session, logs in via the admin login card, verifies the `admin-username-badge` and admin tabs appear, verifies an admin approve mutation without CSRF returns `403`, logs out and verifies the login card returns and the admin API returns `401` again.

Key fixes that made E2E pass:
- Use bracketed CSS selectors (`[data-testid="..."]`) with Playwright.
- Use the inline item picker search input/option (`order-item-search` / `order-item-option`) instead of a non-existent "Pilih item" modal flow; save a stack size (`stack-input` / `stack-save`) before entering order quantity.
- Wait for modals to detach and assert resulting stats/availability rather than relying on transient toasts.
- Upload proof with `page.setInputFiles(selector, { name, mimeType, buffer: Buffer.from(base64, 'base64') })`.
- Solve captcha by extracting `<text>` content from the decoded SVG and supporting `+`, `-`, and `x`.
- Reset the E2E `DATA_DIR` before starting the server so admin bootstrap/rate limits and seed data start clean.

## Running the Application (PowerShell)

```powershell
Set-Location 'E:\Kuliah\Project\Toram Tracker'

# Build the PWA (only needed after web changes)
npm run build -w @toram/web

# Start the server with E2E/dev credentials
$env:DATA_DIR = 'C:\Users\Acer\AppData\Local\Temp\toram-e2e-test'
$env:ADMIN_USERNAME = 'admin'
$env:ADMIN_PASSWORD = 'admin12345'
$env:SERVE_WEB = 'true'
$env:PORT = '8787'
npm run start -w @toram/server
# Visit http://127.0.0.1:8787 — admin login: admin / admin12345
```

```powershell
# In another terminal, from the repo root
npm run typecheck
npm run test
npm run test:e2e -w @toram/web
```

Playwright's config auto-starts the server (with the same temp `DATA_DIR` and admin credentials) if none is running on port 8787.

## Notes / Remaining Items

- No known functional blockers. The background server used during verification was stopped after the final test run.
- `apps/web/e2e/` contains only `toram-tracker-e2e.test.ts`; temporary debug test files and helper scripts were removed.
- The E2E set covers the MVP acceptance, community submission, and admin auth/guard flows; domain rules such as quota reset at 03:00 WIB, transfer total-stock invariance, and undo restore are covered by unit tests in `@toram/core`.
