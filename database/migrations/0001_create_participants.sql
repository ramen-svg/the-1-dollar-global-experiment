-- THE $1 Global Experiment
-- One pseudonymous registration per browser cookie. No names, emails,
-- raw IP addresses, or user-agent strings are stored by this feature.
CREATE TABLE IF NOT EXISTS participants (
  id TEXT PRIMARY KEY,
  browser_key_hash TEXT NOT NULL UNIQUE,
  referral_code TEXT NOT NULL UNIQUE,
  referred_by TEXT,
  source TEXT NOT NULL CHECK (source IN ('direct', 'share', 'youtube', 'instagram', 'tiktok', 'press', 'partner', 'other')),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_participants_created_at ON participants (created_at);
CREATE INDEX IF NOT EXISTS idx_participants_referred_by ON participants (referred_by);
