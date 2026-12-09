import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync, backup } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const SNAP_DIR = path.join(DATA_DIR, 'snapshots');
export const REAL_DB_PATH = path.join(DATA_DIR, 'workbench.sqlite');
export const MASK_DB_PATH = path.join(DATA_DIR, 'workbench-masked.sqlite');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(SNAP_DIR, { recursive: true });

export let realDb = openRealDb(REAL_DB_PATH);
export let maskedDb = openMaskedDb(MASK_DB_PATH, false);

export function openRealDb(dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
  `);
  initRealSchema(db);
  return db;
}

export function openMaskedDb(dbPath, readOnly = false) {
  const db = new DatabaseSync(dbPath, { readOnly });
  if (!readOnly) {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
    `);
    initMaskedSchema(db);
  } else {
    db.exec(`PRAGMA busy_timeout = 5000;`);
  }
  return db;
}

export function getMaskedReadOnlyDb() {
  return new DatabaseSync(MASK_DB_PATH, { readOnly: true });
}

function initRealSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS books (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      standard TEXT NOT NULL DEFAULT 'CAS',
      currency TEXT NOT NULL DEFAULT 'CNY',
      share_ratio_bps INTEGER NOT NULL DEFAULT 10000,
      parent_book_id INTEGER,
      ic_entity_code TEXT DEFAULT '',
      reclass_enabled INTEGER NOT NULL DEFAULT 1,
      contract_liab_mode INTEGER NOT NULL DEFAULT 1,
      period_states_json TEXT NOT NULL DEFAULT '{}',
      materiality_mode TEXT NOT NULL DEFAULT 'standard',
      is_stress_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS coa_mappings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id INTEGER NOT NULL DEFAULT 0,
      account_code TEXT NOT NULL,
      account_name TEXT NOT NULL,
      statement_type TEXT NOT NULL,
      line_item TEXT NOT NULL,
      normal_dir TEXT NOT NULL DEFAULT 'dr',
      is_contra INTEGER NOT NULL DEFAULT 0,
      priority INTEGER NOT NULL DEFAULT 100,
      UNIQUE(book_id, account_code)
    );

    CREATE TABLE IF NOT EXISTS trial_balances (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id INTEGER NOT NULL,
      period TEXT NOT NULL,
      account_code TEXT NOT NULL,
      account_name TEXT NOT NULL,
      open_dr INTEGER NOT NULL DEFAULT 0,
      open_cr INTEGER NOT NULL DEFAULT 0,
      period_dr INTEGER NOT NULL DEFAULT 0,
      period_cr INTEGER NOT NULL DEFAULT 0,
      end_dr INTEGER NOT NULL DEFAULT 0,
      end_cr INTEGER NOT NULL DEFAULT 0,
      UNIQUE(book_id, period, account_code)
    );
    CREATE INDEX IF NOT EXISTS idx_tb_book_period_acc ON trial_balances(book_id, period, account_code);

    CREATE TABLE IF NOT EXISTS aux_balances (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id INTEGER NOT NULL,
      period TEXT NOT NULL,
      account_code TEXT NOT NULL,
      account_name TEXT NOT NULL DEFAULT '',
      aux_dim TEXT NOT NULL DEFAULT '',
      aux_code TEXT NOT NULL DEFAULT '',
      aux_name TEXT NOT NULL DEFAULT '',
      open_dr INTEGER NOT NULL DEFAULT 0,
      open_cr INTEGER NOT NULL DEFAULT 0,
      period_dr INTEGER NOT NULL DEFAULT 0,
      period_cr INTEGER NOT NULL DEFAULT 0,
      end_dr INTEGER NOT NULL DEFAULT 0,
      end_cr INTEGER NOT NULL DEFAULT 0,
      UNIQUE(book_id, period, account_code, aux_dim, aux_code, aux_name)
    );
    CREATE INDEX IF NOT EXISTS idx_aux_book_period_acc ON aux_balances(book_id, period, account_code, aux_code);

    CREATE TABLE IF NOT EXISTS journal_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id INTEGER NOT NULL,
      period TEXT NOT NULL,
      voucher_date TEXT NOT NULL,
      voucher_no TEXT NOT NULL,
      line_no INTEGER NOT NULL DEFAULT 1,
      summary TEXT NOT NULL DEFAULT '',
      account_code TEXT NOT NULL,
      account_name TEXT NOT NULL DEFAULT '',
      account_fullname TEXT NOT NULL DEFAULT '',
      root_code TEXT NOT NULL DEFAULT '',
      root_name TEXT NOT NULL DEFAULT '',
      debit_cents INTEGER NOT NULL DEFAULT 0,
      credit_cents INTEGER NOT NULL DEFAULT 0,
      aux_customer TEXT NOT NULL DEFAULT '',
      aux_supplier TEXT NOT NULL DEFAULT '',
      aux_person TEXT NOT NULL DEFAULT '',
      aux_dept TEXT NOT NULL DEFAULT '',
      maker TEXT NOT NULL DEFAULT '',
      checker TEXT NOT NULL DEFAULT '',
      is_closing INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_je_book_period_vno ON journal_entries(book_id, period, voucher_no);
    CREATE INDEX IF NOT EXISTS idx_je_book_period_acc ON journal_entries(book_id, period, account_code);

    CREATE TABLE IF NOT EXISTS manual_adjustments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id INTEGER NOT NULL,
      period TEXT NOT NULL,
      statement_type TEXT NOT NULL,
      line_item TEXT NOT NULL,
      amount_cents INTEGER NOT NULL DEFAULT 0,
      reason TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '10001',
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS erp_report_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id INTEGER NOT NULL,
      period TEXT NOT NULL,
      statement_type TEXT NOT NULL,
      line_item TEXT NOT NULL,
      erp_amount_cents INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      UNIQUE(book_id, period, statement_type, line_item)
    );

    CREATE TABLE IF NOT EXISTS consol_entities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_code TEXT NOT NULL DEFAULT 'GROUP',
      book_id INTEGER NOT NULL UNIQUE,
      entity_type TEXT NOT NULL DEFAULT 'subsidiary',
      share_ratio_bps INTEGER NOT NULL DEFAULT 10000,
      included INTEGER NOT NULL DEFAULT 1,
      upload_mode_json TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS ic_counterparties (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_book_id INTEGER NOT NULL,
      aux_dim TEXT NOT NULL DEFAULT '',
      aux_code TEXT NOT NULL DEFAULT '',
      aux_name TEXT NOT NULL,
      counterparty_book_id INTEGER NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      UNIQUE(entity_book_id, aux_name)
    );

    CREATE TABLE IF NOT EXISTS consol_elims (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      period TEXT NOT NULL,
      voucher_no TEXT NOT NULL DEFAULT '',
      mode TEXT NOT NULL DEFAULT 'cumulative',
      carry_to_opening INTEGER NOT NULL DEFAULT 0,
      line_item TEXT NOT NULL,
      account_code TEXT NOT NULL DEFAULT '',
      aux_code TEXT NOT NULL DEFAULT '',
      book_id INTEGER DEFAULT 0,
      debit_cents INTEGER NOT NULL DEFAULT 0,
      credit_cents INTEGER NOT NULL DEFAULT 0,
      description TEXT NOT NULL DEFAULT '',
      is_sample INTEGER NOT NULL DEFAULT 0,
      idempotency_key TEXT DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '10001',
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_elim_idem ON consol_elims(idempotency_key) WHERE idempotency_key != '';

    CREATE TABLE IF NOT EXISTS alert_rules (
      code TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      perspective TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      level TEXT NOT NULL DEFAULT 'L2',
      severity TEXT NOT NULL DEFAULT 'medium',
      threshold_num REAL NOT NULL DEFAULT 0,
      threshold_unit TEXT NOT NULL DEFAULT '元',
      mid_month_enabled INTEGER NOT NULL DEFAULT 1,
      preclose_checklist INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      is_custom INTEGER NOT NULL DEFAULT 0,
      rule_spec_json TEXT NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS alert_states (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id INTEGER NOT NULL,
      period TEXT NOT NULL,
      rule_code TEXT NOT NULL,
      item_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      metric_hash TEXT NOT NULL DEFAULT '',
      amount_cents INTEGER NOT NULL DEFAULT 0,
      summary TEXT NOT NULL DEFAULT '',
      perspective TEXT NOT NULL DEFAULT '核算',
      category TEXT NOT NULL DEFAULT '数据质量',
      severity TEXT NOT NULL DEFAULT 'medium',
      drill_json TEXT NOT NULL DEFAULT '{}',
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      UNIQUE(book_id, period, rule_code, item_key)
    );

    CREATE TABLE IF NOT EXISTS alert_whitelist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id INTEGER NOT NULL DEFAULT 0,
      rule_code TEXT NOT NULL,
      item_key TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      UNIQUE(book_id, rule_code, item_key)
    );

    CREATE TABLE IF NOT EXISTS import_presets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      erp_vendor TEXT NOT NULL,
      file_kind TEXT NOT NULL,
      mapping_json TEXT NOT NULL,
      is_builtin INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS users (
      emp_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      dept TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      is_stress_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS user_book_scopes (
      emp_id TEXT NOT NULL,
      book_id INTEGER NOT NULL,
      PRIMARY KEY (emp_id, book_id)
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      emp_id TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      emp_id TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT NOT NULL DEFAULT '',
      detail_json TEXT NOT NULL DEFAULT '{}',
      ip TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS notes_and_feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL DEFAULT 'note',
      book_id INTEGER NOT NULL DEFAULT 0,
      period TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      author_id TEXT NOT NULL DEFAULT '',
      author_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS custom_dashboards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      config_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS desensitize_dict (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL,
      real_name TEXT NOT NULL,
      aliases TEXT NOT NULL DEFAULT '',
      masked_name TEXT NOT NULL,
      UNIQUE(category, real_name)
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id INTEGER NOT NULL,
      emp_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '新对话',
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE INDEX IF NOT EXISTS idx_ai_sess_book ON ai_sessions(book_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS ai_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL,
      role TEXT NOT NULL,
      real_text TEXT NOT NULL,
      masked_text TEXT NOT NULL DEFAULT '',
      tools_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE INDEX IF NOT EXISTS idx_ai_msg_sess ON ai_messages(session_id, id ASC);
  `);

  // Safe idempotent schema migrations for v7.1
  const safeAlter = (sql) => {
    try { db.exec(sql); } catch {}
  };
  safeAlter("ALTER TABLE books ADD COLUMN data_origin TEXT NOT NULL DEFAULT 'real'");
  safeAlter("ALTER TABLE books ADD COLUMN credit_code TEXT NOT NULL DEFAULT ''");
  safeAlter("ALTER TABLE books ADD COLUMN enable_period TEXT NOT NULL DEFAULT ''");
  safeAlter("ALTER TABLE alert_states ADD COLUMN self_note TEXT NOT NULL DEFAULT ''");
  safeAlter("ALTER TABLE custom_dashboards ADD COLUMN book_id INTEGER NOT NULL DEFAULT 0");
  safeAlter("ALTER TABLE custom_dashboards ADD COLUMN tab_key TEXT NOT NULL DEFAULT 'overview'");
}

function initMaskedSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS masked_books (
      book_id INTEGER PRIMARY KEY,
      masked_code TEXT NOT NULL,
      masked_name TEXT NOT NULL,
      standard TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS masked_tb (
      book_id INTEGER NOT NULL,
      period TEXT NOT NULL,
      account_code TEXT NOT NULL,
      account_name TEXT NOT NULL,
      open_dr INTEGER NOT NULL DEFAULT 0,
      open_cr INTEGER NOT NULL DEFAULT 0,
      period_dr INTEGER NOT NULL DEFAULT 0,
      period_cr INTEGER NOT NULL DEFAULT 0,
      end_dr INTEGER NOT NULL DEFAULT 0,
      end_cr INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (book_id, period, account_code)
    );
    CREATE TABLE IF NOT EXISTS masked_aux (
      book_id INTEGER NOT NULL,
      period TEXT NOT NULL,
      account_code TEXT NOT NULL,
      aux_dim TEXT NOT NULL,
      aux_code TEXT NOT NULL,
      masked_aux_name TEXT NOT NULL,
      open_dr INTEGER NOT NULL DEFAULT 0,
      open_cr INTEGER NOT NULL DEFAULT 0,
      period_dr INTEGER NOT NULL DEFAULT 0,
      period_cr INTEGER NOT NULL DEFAULT 0,
      end_dr INTEGER NOT NULL DEFAULT 0,
      end_cr INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS masked_je (
      book_id INTEGER NOT NULL,
      period TEXT NOT NULL,
      voucher_date TEXT NOT NULL,
      voucher_no TEXT NOT NULL,
      line_no INTEGER NOT NULL,
      masked_summary TEXT NOT NULL,
      account_code TEXT NOT NULL,
      account_name TEXT NOT NULL,
      debit_cents INTEGER NOT NULL,
      credit_cents INTEGER NOT NULL,
      masked_aux TEXT NOT NULL DEFAULT '',
      is_closing INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_mje_bp ON masked_je(book_id, period, account_code);
    CREATE TABLE IF NOT EXISTS masked_alerts (
      book_id INTEGER NOT NULL,
      period TEXT NOT NULL,
      rule_code TEXT NOT NULL,
      category TEXT NOT NULL,
      perspective TEXT NOT NULL,
      status TEXT NOT NULL,
      severity TEXT NOT NULL,
      masked_summary TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      masked_note TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS masked_notes (
      book_id INTEGER NOT NULL,
      period TEXT NOT NULL,
      masked_text TEXT NOT NULL
    );
  `);
  try { db.exec("ALTER TABLE masked_alerts ADD COLUMN masked_note TEXT NOT NULL DEFAULT ''"); } catch {}
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, origHex] = stored.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  const orig = Buffer.from(origHex, 'hex');
  if (derived.length !== orig.length) return false;
  return crypto.timingSafeEqual(derived, orig);
}

export function getSetting(key, fallback = null) {
  const row = realDb.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(key);
  if (!row) return fallback;
  try { return JSON.parse(row.value_json); } catch { return fallback; }
}

export function setSetting(key, val) {
  realDb.prepare(`
    INSERT INTO app_settings(key, value_json) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
  `).run(key, JSON.stringify(val));
}

export function writeAudit(empId, action, target = '', detail = {}, ip = '') {
  realDb.prepare(`
    INSERT INTO audit_logs(emp_id, action, target, detail_json, ip)
    VALUES (?, ?, ?, ?, ?)
  `).run(empId || 'system', action, target, JSON.stringify(detail), ip);
}

export async function createSnapshot(reason = 'manual') {
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const safeReason = String(reason).replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, '_').slice(0, 30);
  const name = `snap_${ts}_${safeReason}.sqlite`;
  const dest = path.join(SNAP_DIR, name);
  await backup(realDb, dest);
  const files = fs.readdirSync(SNAP_DIR)
    .filter((f) => f.endsWith('.sqlite'))
    .sort()
    .reverse();
  for (const old of files.slice(10)) {
    try { fs.unlinkSync(path.join(SNAP_DIR, old)); } catch {}
  }
  return { name, path: dest, createdAt: new Date().toISOString() };
}

export function listSnapshots() {
  return fs.readdirSync(SNAP_DIR)
    .filter((f) => f.endsWith('.sqlite'))
    .sort()
    .reverse()
    .map((f) => {
      const st = fs.statSync(path.join(SNAP_DIR, f));
      return { name: f, size: st.size, mtime: st.mtime.toISOString() };
    });
}

export function restoreSnapshot(name) {
  const safe = path.basename(name);
  const src = path.join(SNAP_DIR, safe);
  if (!fs.existsSync(src)) throw new Error('快照文件不存在');
  try { realDb.close(); } catch {}
  for (const suffix of ['', '-wal', '-shm']) {
    const p = REAL_DB_PATH + suffix;
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
  fs.copyFileSync(src, REAL_DB_PATH);
  realDb = openRealDb(REAL_DB_PATH);
  return { restored: safe };
}

export function exportEncryptedBackup(password) {
  if (!password || password.length < 4) throw new Error('加密密码至少 4 位');
  const tmpSnap = path.join(DATA_DIR, `_tmp_export_${Date.now()}.sqlite`);
  // checkpoint WAL into main before copying
  realDb.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  fs.copyFileSync(REAL_DB_PATH, tmpSnap);
  const raw = fs.readFileSync(tmpSnap);
  try { fs.unlinkSync(tmpSnap); } catch {}
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(password, salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(raw), cipher.final()]);
  const tag = cipher.getAuthTag();
  const header = Buffer.from('ZHWBK07\0', 'utf8'); // 8 bytes magic
  return Buffer.concat([header, salt, iv, tag, enc]);
}

export function importEncryptedBackup(buf, password) {
  if (!Buffer.isBuffer(buf) || buf.length < 60) throw new Error('备份文件损坏或格式无效');
  const magic = buf.subarray(0, 8).toString('utf8');
  if (magic !== 'ZHWBK07\0') throw new Error('不是有效的智衡工作台加密备份包 (.zhwb)');
  const salt = buf.subarray(8, 24);
  const iv = buf.subarray(24, 36);
  const tag = buf.subarray(36, 52);
  const enc = buf.subarray(52);
  const key = crypto.scryptSync(password, salt, 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  let plain;
  try {
    plain = Buffer.concat([decipher.update(enc), decipher.final()]);
  } catch {
    throw new Error('备份密码错误或数据已被篡改');
  }
  if (plain.subarray(0, 15).toString('utf8') !== 'SQLite format 3') {
    throw new Error('解密后不是合法 SQLite 数据库');
  }
  try { realDb.close(); } catch {}
  for (const suffix of ['', '-wal', '-shm']) {
    const p = REAL_DB_PATH + suffix;
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
  fs.writeFileSync(REAL_DB_PATH, plain);
  realDb = openRealDb(REAL_DB_PATH);
  return { ok: true, size: plain.length };
}

export function toCents(val) {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') {
    const c = Math.round(val * 100);
    return c === 0 ? 0 : c;
  }
  const s = String(val).replace(/,/g, '').replace(/￥|¥|\s/g, '').trim();
  if (!s || s === '-' || s === '--') return 0;
  const n = Number(s);
  if (!Number.isFinite(n)) return 0;
  const c = Math.round(n * 100);
  return c === 0 ? 0 : c;
}

export function normalizeCents(c) {
  const n = Math.round(Number(c) || 0);
  return n === 0 ? 0 : n;
}

export function centsToYuan(cents) {
  const c = normalizeCents(cents);
  return Number((c / 100).toFixed(2));
}

export function formatYuan(cents) {
  const c = normalizeCents(cents);
  const neg = c < 0;
  const abs = Math.abs(c);
  const intPart = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const decPart = String(abs % 100).padStart(2, '0');
  return `${neg ? '-' : ''}${intPart}.${decPart}`;
}
