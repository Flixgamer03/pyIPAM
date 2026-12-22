-- Database schema of version 1.0.0 (before IP ranges), used by test_ip_ranges.py
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  session_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT, last_login TEXT
);
CREATE TABLE IF NOT EXISTS sections(
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS vlans(
  id INTEGER PRIMARY KEY,
  number INTEGER NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS subnets(
  id INTEGER PRIMARY KEY,
  section_id INTEGER NOT NULL REFERENCES sections(id) ON DELETE RESTRICT,
  cidr TEXT NOT NULL,
  version INTEGER NOT NULL,
  prefix INTEGER NOT NULL,
  start_key TEXT NOT NULL,
  end_key TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  vlan_id INTEGER REFERENCES vlans(id) ON DELETE SET NULL,
  gateway TEXT NOT NULL DEFAULT '',
  dns TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS addresses(
  id INTEGER PRIMARY KEY,
  subnet_id INTEGER NOT NULL REFERENCES subnets(id) ON DELETE CASCADE,
  ip TEXT NOT NULL,
  ip_key TEXT NOT NULL,
  hostname TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  mac TEXT NOT NULL DEFAULT '',
  owner TEXT NOT NULL DEFAULT '',
  device_type TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  note TEXT NOT NULL DEFAULT '',
  last_seen TEXT,
  created_at TEXT, updated_at TEXT, updated_by TEXT,
  UNIQUE(subnet_id, ip)
);
CREATE INDEX IF NOT EXISTS idx_addresses_key ON addresses(ip_key);
CREATE INDEX IF NOT EXISTS idx_addresses_subnet ON addresses(subnet_id);
CREATE TABLE IF NOT EXISTS scans(
  subnet_id INTEGER PRIMARY KEY REFERENCES subnets(id) ON DELETE CASCADE,
  ts TEXT, alive TEXT
);
CREATE TABLE IF NOT EXISTS changelog(
  id INTEGER PRIMARY KEY, ts TEXT, username TEXT, action TEXT,
  object_type TEXT, object_id INTEGER, summary TEXT
);
CREATE TABLE IF NOT EXISTS login_attempts(
  id INTEGER PRIMARY KEY, ts REAL, remote TEXT, username TEXT, ok INTEGER
);
