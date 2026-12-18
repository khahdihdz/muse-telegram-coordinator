-- Bot điều phối 20 Muse — schema khởi tạo.
-- Mọi mốc thời gian lưu dạng Unix epoch mili-giây.

CREATE TABLE IF NOT EXISTS workers (
  slot TEXT PRIMARY KEY,               -- muse-01 .. muse-20
  telegram_id INTEGER NOT NULL UNIQUE, -- mỗi Telegram ID chỉ gắn một slot
  username TEXT,
  registered_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS invites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slot TEXT NOT NULL,
  code_hash TEXT NOT NULL UNIQUE,      -- chỉ lưu SHA-256 của mã mời, không lưu mã gốc
  expires_at INTEGER NOT NULL,
  used_at INTEGER,                     -- NULL = chưa dùng
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invites_slot ON invites (slot);

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  deadline_at INTEGER,                 -- NULL = không đặt deadline
  created_by INTEGER NOT NULL,         -- Telegram ID của admin giao việc
  created_at INTEGER NOT NULL,
  cancelled_at INTEGER
);

CREATE TABLE IF NOT EXISTS assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES tasks (id),
  slot TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','accepted','submitted','approved','returned','error','cancelled')),
  result TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  submitted_at INTEGER,
  last_reminded_at INTEGER,
  UNIQUE (task_id, slot)
);
CREATE INDEX IF NOT EXISTS idx_assignments_slot_status ON assignments (slot, status);
CREATE INDEX IF NOT EXISTS idx_assignments_status ON assignments (status);
