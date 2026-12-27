# Toram Tracker

Offline-first PWA (Indonesian UI) for multi-account Toram Online spina farmers: shared item catalog, farming/order/stock ledger, gift quota tracking, community item submissions, and admin approval.

## Prerequisites

- Node.js 24 (server uses the built-in `node:sqlite` module)
- npm 10

## Installation

```bash
# Install dependencies for all workspaces (packages/*, apps/*)
npm install

# Generate web seed data and build the PWA into apps/web/dist
npm run build

# Start the server (serves the API and the built PWA on http://127.0.0.1:8787)
npm run start -w @toram/server
```

> **Note:** the server serves `apps/web/dist` with `wildcard: false`. Rebuild the web app with `npm run build -w @toram/web` (or `npm run build`) and **restart the server** after any web change.

## Available Scripts

### Root level

| Script | Description |
|--------|-------------|
| `npm install` | Install all workspace dependencies |
| `npm run build` | Generate web seed data and build the web PWA |
| `npm run typecheck` | Type-check all workspaces (`core`, `server`, `web`) |
| `npm run test` | Run all unit tests (`core`, `server`, `web`) |
| `npm run test:e2e` | Run Playwright E2E tests (`@toram/web`) |
| `npm run dev` | Run server and web dev servers concurrently |
| `npm run start` | Start the Fastify server (serves built web if present) |
| `npm run admin:create -- --username <name> --password <min 8 chars>` | Create/update an admin user |

### `@toram/core`

| Script | Description |
|--------|-------------|
| `npm run test` | Run 52 core unit tests (5 files) |
| `npm run typecheck` | Type-check core |

### `@toram/server`

| Script | Description |
|--------|-------------|
| `npm run test` | Run 28 server tests (3 files) |
| `npm run typecheck` | Type-check server |
| `npm run dev` | Start server with `tsx watch` |
| `npm run start` | Start server with `tsx` |

### `@toram/web`

| Script | Description |
|--------|-------------|
| `npm run test` | Run 18 web unit tests (3 files) |
| `npm run typecheck` | Type-check web application |
| `npm run build` | Build PWA (output to `apps/web/dist`, 19 precache entries, ~2.1 MiB) |
| `npm run test:e2e` | Run 3 Playwright E2E tests (3 suites) |

## Architecture

### Monorepo Structure

```
Toram-Tracker/
├── apps/
│   ├── server/     # Fastify 5 API + built-in SQLite (node:sqlite)
│   └── web/        # React 19 + Vite 8 PWA (Zustand + IndexedDB)
├── packages/
│   └── core/       # Shared domain logic, schemas, and formatting
├── doc/
│   ├── PRD_Toram_Tracker_v0.2.md
│   └── toram-items.json  # 8,490 seed items
└── scripts/        # Build helpers (e.g. build-web-seed.mjs)
```

### Stack

- **Web**: React 19 + Vite 8 + TypeScript 5.9 (strict, ESM)
- **PWA**: `vite-plugin-pwa` (Workbox service worker precache)
- **State/persistence**: Zustand + `idb` (IndexedDB) for offline-first local data
- **Routing**: `react-router-dom` v7
- **Server**: Fastify 5 + `@fastify/cookie` + `@fastify/static` + Node's `node:sqlite`
- **Testing**: Vitest (unit) + Playwright (E2E)

### Domain Rules (from PRD v0.2)

1. **Quota reset at 03:00 WIB** – daily gift quota resets at 03:00 Western Indonesian Time
2. **Farming → gudang transfer keeps total stock unchanged** – moving stock between own accounts preserves total stock
3. **Undo restores stock/quota/remaining** – undoing a ledger entry restores quantities and gift quota
4. **Admin authentication guards (401/403)** – admin routes require a valid session cookie; admin mutations also require a matching `X-CSRF-Token` header
5. **Community item submission with captcha and proof** – submissions require solving an arithmetic captcha and (recommended) proof image/link
6. **Pending → approved workflow** – submitted items start as `menunggu` (pending); they stay private to the submitter's device until an admin approves them into the shared catalog

## API Endpoints

| Method | Path | Notes |
|--------|------|-------|
| `GET` | `/api/health` | Server status, catalog version, item counts |
| `GET` | `/api/catalog?since=<version>` | Shared catalog delta sync |
| `POST` | `/api/captcha` | Create a one-time arithmetic captcha |
| `POST` | `/api/submissions` | Create a community item submission (pending) |
| `GET` | `/api/submissions/:id` | Submission status |
| `GET` | `/api/admin/session` | Current admin session info |
| `POST` | `/api/admin/login` | Log in as admin (sets `tt_admin` cookie) |
| `POST` | `/api/admin/logout` | End admin session |
| `GET` | `/api/admin/submissions` | List submissions (admin only, 401 without session) |
| `PATCH` | `/api/admin/submissions/:id` | Edit submission fields (admin + CSRF) |
| `POST` | `/api/admin/submissions/:id/approve` | Approve submission (admin + CSRF) |
| `POST` | `/api/admin/submissions/:id/reject` | Reject submission (admin + CSRF) |
| `GET` | `/api/admin/items` | Search catalog items (admin only) |
| `PATCH` | `/api/admin/items/:id` | Edit a catalog item (admin + CSRF) |

## Configuration

Salin `.env.example` menjadi `.env` di root repository lalu sesuaikan nilainya. Script server (`npm run dev`, `npm run start -w @toram/server`, `seed:import`, dan `admin:create`) otomatis memuat file tersebut. Path relatif di `.env` dihitung dari root repository.

Environment variables for the server:

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `8787` | Server port |
| `HOST` | `127.0.0.1` | Server host |
| `DATA_DIR` | `apps/server/data` | Persistent data directory (SQLite + uploads) |
| `DB_PATH` | `<DATA_DIR>/toram-tracker.sqlite` | Override SQLite file path |
| `UPLOAD_DIR` | `<DATA_DIR>/uploads` | Override proof upload directory |
| `ADMIN_USERNAME` | *(empty)* | Admin username bootstrapped at server start |
| `ADMIN_PASSWORD` | *(empty)* | Admin password (min 8 chars) bootstrapped at server start |
| `SERVE_WEB` | `true` | Serve built web files (set `false` to disable) |
| `WEB_DIST_DIR` | `apps/web/dist` | Path to pre-built web dist |
| `CAPTCHA_TTL_MINUTES` | `10` | Captcha time-to-live |
| `PROOF_MAX_BYTES` | `2097152` | Max proof upload size (2 MiB) |
| `SESSION_TTL_HOURS` | `12` | Admin session TTL |
| `COOKIE_SECURE` | `false` | Set `true` when serving over HTTPS |
| `LOGIN_MAX_ATTEMPTS` / `LOGIN_WINDOW_MINUTES` | `10` / `15` | Login rate limit |
| `SUBMISSIONS_PER_DEVICE_HOUR` / `SUBMISSIONS_PER_IP_HOUR` | `5` / `10` | Submission rate limits |
| `SUBMISSIONS_PER_DEVICE_DAY` / `SUBMISSIONS_PER_IP_DAY` | `20` / `40` | Submission rate limits |

PowerShell example for local/E2E use:

```powershell
$env:DATA_DIR = 'C:\Users\Acer\AppData\Local\Temp\toram-e2e-test'
$env:ADMIN_USERNAME = 'admin'
$env:ADMIN_PASSWORD = 'admin12345'
$env:SERVE_WEB = 'true'
$env:PORT = '8787'
npm run start -w @toram/server
# open http://127.0.0.1:8787 ; admin login: admin / admin12345
```

## Acceptance Flow (MVP)

Covered by `apps/web/e2e/toram-tracker-e2e.test.ts`:

1. **MVP flow** – create farming account with a 30-Day Ticket, create gudang account, create customer, create order for 500 stk (due in 3 days; the order form auto-applies the suggested allocation to the farming account), record 500 stk farming linked to the order, deliver 100 stk via gift, verify delivered = 100 stk and remaining = 400 stk.
   - Note: seed items have no preset stack size (`stackSize: null`), so the test fills the local stack editor (e.g. 99 item/stk) before entering order quantity.
2. **Community item submission** – guest opens the submission modal from the Items page, fills name/type/stack and a drop source, reads the arithmetic captcha from the SVG data URL and answers it, uploads a PNG proof, submits, sees the submission with status `menunggu`, and finds the item usable as a private (`Pribadi`) item.
3. **Admin authentication** – unauthenticated admin API access returns 401; login shows the username badge and admin tabs; an admin mutation without the CSRF token returns 403; logout ends the session and admin API returns 401 again.

### E2E Tests

```bash
npm run test:e2e -w @toram/web
# or from repo root
npm run test:e2e
```

- `apps/web/playwright.config.ts` uses `baseURL: http://127.0.0.1:8787` and a `webServer` block that starts `npm run start -w @toram/server` automatically if no server is already running (`reuseExistingServer: true`), with the temp `DATA_DIR` and admin credentials shown above.
- Current result: **3 passed (3 suites)** — MVP acceptance flow, community item submission, admin authentication.

## Test Status

| Workspace | Suite | Tests | Status |
|-----------|-------|-------|--------|
| `@toram/core` | Unit (Vitest) | 52 | ✅ Passing |
| `@toram/server` | Unit/integration (Vitest) | 28 | ✅ Passing |
| `@toram/web` | Unit (Vitest) | 18 | ✅ Passing |
| `@toram/web` | E2E (Playwright) | 3 | ✅ Passing |
| **Total** | | **101** | ✅ All passing |

Typecheck (`npm run typecheck`) is clean for all three workspaces.

## Development

```bash
# Type-check everything
npm run typecheck

# Run all unit tests
npm run test

# Run E2E tests (server must be built and either running or auto-started by Playwright)
npm run test:e2e
```

### Debugging

- Server logs: output of `npm run start -w @toram/server`
- Web console: browser DevTools → Console
- IndexedDB: DevTools → Application → IndexedDB
- Service worker: DevTools → Application → Service Workers
- Playwright failures keep traces/screenshots in `test-results/` (configured via `trace: 'retain-on-failure'`, `screenshot: 'only-on-failure'`)
