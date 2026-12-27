export const POSTGRES_SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY,
  nexus_id INTEGER,
  name TEXT NOT NULL,
  name_id TEXT,
  type TEXT NOT NULL,
  process_material TEXT,
  process_point DOUBLE PRECISION,
  sell_price DOUBLE PRECISION,
  stack_size INTEGER,
  sources TEXT NOT NULL DEFAULT '[]',
  origin TEXT NOT NULL CHECK (origin IN ('seed', 'community', 'admin')),
  submission_id TEXT,
  edited_by_admin INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_version ON items (version);
CREATE INDEX IF NOT EXISTS idx_items_origin ON items (origin);

CREATE TABLE IF NOT EXISTS item_history (
  id BIGSERIAL PRIMARY KEY,
  item_id INTEGER NOT NULL,
  changed_at TEXT NOT NULL,
  changed_by TEXT,
  source TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT
);
CREATE INDEX IF NOT EXISTS idx_item_history_item ON item_history (item_id, changed_at);
CREATE INDEX IF NOT EXISTS idx_items_submission ON items (submission_id);

CREATE TABLE IF NOT EXISTS item_submissions (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('baru', 'perubahan')),
  item_id INTEGER,
  base_item_version INTEGER,
  item_name_snapshot TEXT,
  base_snapshot TEXT,
  proposed TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  proof_url TEXT,
  proof_image_path TEXT,
  proposer_name TEXT NOT NULL DEFAULT '',
  proposer_email TEXT,
  status TEXT NOT NULL CHECK (status IN ('menunggu', 'disetujui', 'ditolak', 'dibatalkan')),
  rejection_reason TEXT,
  reviewed_at TEXT,
  reviewed_by TEXT,
  resulting_item_id INTEGER
);
CREATE INDEX IF NOT EXISTS idx_submissions_status ON item_submissions (status, created_at);
CREATE INDEX IF NOT EXISTS idx_submissions_user ON item_submissions (user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_submissions_item ON item_submissions (item_id);
CREATE INDEX IF NOT EXISTS idx_submissions_resulting_item ON item_submissions (resulting_item_id);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  google_sub TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('pemain', 'admin')),
  status TEXT NOT NULL CHECK (status IN ('aktif', 'diblokir')),
  created_at TEXT NOT NULL,
  last_active_at TEXT,
  last_seen_at TEXT,
  device_type TEXT
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  csrf_token TEXT NOT NULL,
  device TEXT NOT NULL DEFAULT '',
  device_type TEXT,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);

CREATE TABLE IF NOT EXISTS user_accounts (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE TABLE IF NOT EXISTS user_customers (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE TABLE IF NOT EXISTS user_orders (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE TABLE IF NOT EXISTS user_allocations (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE TABLE IF NOT EXISTS user_ledger (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE TABLE IF NOT EXISTS user_stock_targets (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE TABLE IF NOT EXISTS user_settings (
  user_id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS user_sync_mutations (
  user_id TEXT NOT NULL,
  mutation_id TEXT NOT NULL,
  processed_at TEXT NOT NULL,
  PRIMARY KEY (user_id, mutation_id)
);

CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  message TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  expires_at TEXT
);

CREATE TABLE IF NOT EXISTS audit_log (
  id BIGSERIAL PRIMARY KEY,
  at TEXT NOT NULL,
  actor_email TEXT,
  action TEXT NOT NULL,
  object_type TEXT NOT NULL,
  object_id TEXT,
  old_value TEXT,
  new_value TEXT,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log (at);

CREATE TABLE IF NOT EXISTS game_monsters (
  id INTEGER PRIMARY KEY,
  name_en TEXT,
  name_id TEXT
);
CREATE TABLE IF NOT EXISTS game_maps (
  id INTEGER PRIMARY KEY,
  name_en TEXT,
  name_id TEXT
);
CREATE TABLE IF NOT EXISTS game_item_details (
  nexus_id INTEGER PRIMARY KEY,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS game_reference (
  key TEXT PRIMARY KEY,
  data TEXT NOT NULL
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sessions_user' AND conrelid = 'sessions'::regclass) THEN
    ALTER TABLE sessions ADD CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_user_accounts_user' AND conrelid = 'user_accounts'::regclass) THEN
    ALTER TABLE user_accounts ADD CONSTRAINT fk_user_accounts_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_user_customers_user' AND conrelid = 'user_customers'::regclass) THEN
    ALTER TABLE user_customers ADD CONSTRAINT fk_user_customers_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_user_orders_user' AND conrelid = 'user_orders'::regclass) THEN
    ALTER TABLE user_orders ADD CONSTRAINT fk_user_orders_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_user_allocations_user' AND conrelid = 'user_allocations'::regclass) THEN
    ALTER TABLE user_allocations ADD CONSTRAINT fk_user_allocations_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_user_ledger_user' AND conrelid = 'user_ledger'::regclass) THEN
    ALTER TABLE user_ledger ADD CONSTRAINT fk_user_ledger_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_user_stock_targets_user' AND conrelid = 'user_stock_targets'::regclass) THEN
    ALTER TABLE user_stock_targets ADD CONSTRAINT fk_user_stock_targets_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_user_settings_user' AND conrelid = 'user_settings'::regclass) THEN
    ALTER TABLE user_settings ADD CONSTRAINT fk_user_settings_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_user_sync_mutations_user' AND conrelid = 'user_sync_mutations'::regclass) THEN
    ALTER TABLE user_sync_mutations ADD CONSTRAINT fk_user_sync_mutations_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_item_submissions_user' AND conrelid = 'item_submissions'::regclass) THEN
    ALTER TABLE item_submissions ADD CONSTRAINT fk_item_submissions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_item_submissions_item' AND conrelid = 'item_submissions'::regclass) THEN
    ALTER TABLE item_submissions ADD CONSTRAINT fk_item_submissions_item FOREIGN KEY (item_id) REFERENCES items (id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_item_submissions_resulting_item' AND conrelid = 'item_submissions'::regclass) THEN
    ALTER TABLE item_submissions ADD CONSTRAINT fk_item_submissions_resulting_item FOREIGN KEY (resulting_item_id) REFERENCES items (id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_items_submission' AND conrelid = 'items'::regclass) THEN
    ALTER TABLE items ADD CONSTRAINT fk_items_submission FOREIGN KEY (submission_id) REFERENCES item_submissions (id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_item_history_item' AND conrelid = 'item_history'::regclass) THEN
    ALTER TABLE item_history ADD CONSTRAINT fk_item_history_item FOREIGN KEY (item_id) REFERENCES items (id) ON DELETE RESTRICT;
  END IF;
END
$$;
`;
