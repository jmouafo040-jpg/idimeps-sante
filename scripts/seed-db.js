/* IDIMEPS-Santé — Importe les données de démonstration dans MySQL (WampServer) */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const CURL_BIN = process.env.IDM_CURL || (process.platform === 'win32' ? 'curl.exe' : 'curl');
const DB_URL = process.env.IDM_DB_URL || 'http://127.0.0.1/idimeps-sante/api/state.php';
const TMP = path.join(ROOT, 'server', 'data', 'seed-state.json');

function loadSeed() {
  const code = fs.readFileSync(path.join(ROOT, 'assets', 'js', 'data.js'), 'utf8');
  const storage = {};
  const sandbox = {
    console: console,
    Promise: Promise,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    localStorage: {
      getItem: function (key) { return Object.prototype.hasOwnProperty.call(storage, key) ? storage[key] : null; },
      setItem: function (key, value) { storage[key] = String(value); },
      removeItem: function (key) { delete storage[key]; }
    },
    location: {
      protocol: 'http:',
      hostname: '127.0.0.1',
      port: '80',
      origin: 'http://127.0.0.1',
      pathname: '/idimeps-sante/index.html'
    },
    fetch: function () { return Promise.resolve({ ok: false }); }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'data.js' });
  return sandbox.window.IDM.store.seed();
}

try {
  const db = loadSeed();
  fs.mkdirSync(path.dirname(TMP), { recursive: true });
  fs.writeFileSync(TMP, JSON.stringify(db, null, 2), 'utf8');
  const result = spawnSync(CURL_BIN, [
    '-sS', '--max-time', '30', '-X', 'POST',
    '-H', 'Content-Type: application/json',
    '--data-binary', '@-', DB_URL
  ], { encoding: 'utf8', input: JSON.stringify(db) });

  if (result.error) throw result.error;
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.status !== 0) process.exit(result.status || 1);

  let response;
  try { response = JSON.parse((result.stdout || '').trim()); }
  catch (e) { throw new Error('Réponse MySQL invalide'); }
  if (!response.ok) throw new Error(response.error || 'Import MySQL refusé');
  console.log(JSON.stringify({ ok: true, file: TMP, updatedAt: response.updatedAt || null }));
} catch (e) {
  console.error('[IDIMEPS] Import MySQL impossible :', e.message);
  process.exit(1);
}
