'use strict';
// Base de datos SQLite (node:sqlite, sin dependencias). En Railway vive en el volumen montado en /data.
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

function dataDir() {
  return path.resolve(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, '..', 'data'));
}

function openDb(dir = dataDir()) {
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'generador-qr.sqlite'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      pass_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      stripe_customer_id TEXT UNIQUE,
      sub_id TEXT,
      sub_status TEXT NOT NULL DEFAULT 'none',
      sub_price_id TEXT,
      sub_interval TEXT,
      sub_period_end INTEGER,
      sub_cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
      manual_pro INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS password_resets (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      used_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS qr_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('static','dynamic')),
      name TEXT NOT NULL,
      folder TEXT NOT NULL DEFAULT '',
      code TEXT UNIQUE,
      destination TEXT,
      content TEXT,
      design TEXT NOT NULL DEFAULT '{}',
      paused INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_qr_user ON qr_codes(user_id);
    CREATE TABLE IF NOT EXISTS scans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      qr_id INTEGER NOT NULL REFERENCES qr_codes(id) ON DELETE CASCADE,
      ts INTEGER NOT NULL,
      day TEXT NOT NULL,
      country TEXT,
      city TEXT,
      device TEXT,
      os TEXT,
      visitor_hash TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_scans_qr ON scans(qr_id, ts);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS stripe_events (id TEXT PRIMARY KEY, received_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      user_id INTEGER,
      email TEXT,
      customer_id TEXT,
      subscription_id TEXT,
      amount_paid INTEGER NOT NULL DEFAULT 0,
      currency TEXT,
      status TEXT,
      price_id TEXT,
      interval TEXT,
      created_at INTEGER NOT NULL
    );
  `);
  // Migraciones ligeras
  const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (!cols.includes('last_login_at')) db.exec('ALTER TABLE users ADD COLUMN last_login_at INTEGER');
  return db;
}

function getSetting(db, key) {
  const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return r ? r.value : null;
}
function setSetting(db, key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
}

// Secreto para firmar cookies CSRF y hashear IPs. Se guarda en el volumen para que sobreviva reinicios.
function appSecret(db) {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32) return process.env.SESSION_SECRET;
  let s = getSetting(db, 'app_secret');
  if (!s || s.length < 32) { s = crypto.randomBytes(48).toString('hex'); setSetting(db, 'app_secret', s); }
  return s;
}

module.exports = { openDb, dataDir, getSetting, setSetting, appSecret };
