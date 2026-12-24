/* IDIMEPS-Santé — Stockage des sessions de paiement (MySQL via WampServer ou JSON local) */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'payments.json');

const USE_MYSQL = String(process.env.IDM_DB_USE_MYSQL || '') === '1';
const CURL_BIN = process.env.IDM_CURL || (process.platform === 'win32' ? 'curl.exe' : 'curl');
const DB_URL = process.env.IDM_DB_URL || 'http://127.0.0.1/idimeps-sante/api/state.php';
const DB_KEY = process.env.IDM_DB_KEY || 'idimeps-node-bridge';
const PAYMENTS_URL = DB_URL + (DB_URL.indexOf('?') >= 0 ? '&' : '?') + 'scope=payments';

const EMPTY = {
  version: 1,
  sessions: {},
  subscriptions: {},
  webhookEvents: [],
  counters: { session: 0 }
};

function normalize(parsed) {
  return Object.assign({}, EMPTY, parsed || {}, {
    sessions: (parsed && parsed.sessions) || {},
    subscriptions: (parsed && parsed.subscriptions) || {},
    webhookEvents: (parsed && parsed.webhookEvents) || [],
    counters: Object.assign({}, EMPTY.counters, (parsed && parsed.counters) || {})
  });
}

function ensure() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function fileRead() {
  ensure();
  try {
    return normalize(JSON.parse(fs.readFileSync(DB_FILE, 'utf8')));
  } catch (e) {
    return normalize(JSON.parse(JSON.stringify(EMPTY)));
  }
}

function fileWrite(db) {
  ensure();
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, DB_FILE);
}

function dbRequest(body) {
  const args = ['-sS', '--max-time', '15', '-H', 'X-IDM-Server-Key: ' + DB_KEY];
  if (body !== undefined) {
    args.push('-X', 'POST', '-H', 'Content-Type: application/json', '--data-binary', '@-');
  }
  args.push(PAYMENTS_URL);
  const raw = execFileSync(CURL_BIN, args, {
    input: body === undefined ? '' : JSON.stringify(body),
    encoding: 'utf8',
    timeout: 20000,
    maxBuffer: 8 * 1024 * 1024
  });
  let parsed;
  try { parsed = JSON.parse(raw.trim()); }
  catch (e) { throw new Error('Réponse MySQL invalide'); }
  if (!parsed || parsed.ok === false) throw new Error((parsed && parsed.error) || 'Erreur MySQL');
  return parsed;
}

function mysqlRead() {
  return normalize(dbRequest().store);
}

function mysqlWrite(db) {
  dbRequest({
    sessions: db.sessions || {},
    subscriptions: db.subscriptions || {},
    webhookEvents: db.webhookEvents || [],
    counters: db.counters || EMPTY.counters
  });
}

function read() {
  if (!USE_MYSQL) return fileRead();
  try {
    return mysqlRead();
  } catch (e) {
    console.warn('[IDIMEPS] MySQL indisponible, repli sur payments.json :', e.message);
    return fileRead();
  }
}

function write(db) {
  if (!USE_MYSQL) return fileWrite(db);
  try {
    mysqlWrite(db);
  } catch (e) {
    console.warn('[IDIMEPS] Écriture MySQL impossible, repli sur payments.json :', e.message);
    fileWrite(db);
  }
}

function update(fn) {
  const db = read();
  const result = fn(db);
  write(db);
  return result === undefined ? db : result;
}

function nextSessionNumber(db) {
  db.counters.session = (db.counters.session || 0) + 1;
  return db.counters.session;
}

module.exports = { read, write, update, nextSessionNumber, DB_FILE, mysqlEnabled: USE_MYSQL };
