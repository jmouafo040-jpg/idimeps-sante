/* IDIMEPS-Santé — téléchargement direct du LLM Qwen (Node >= 18).
 * Contourne le DNS local défaillant (IP privée 172.31.x) en résolvant via un
 * résolveur public (8.8.8.8/1.1.1.1), en mettant les IP en cache et en suivant
 * les redirections manuelles avec Host/SNI explicites.
 *
 * La reprise s'appuie sur un fichier d'état `.chunks.json` : un chunk n'est
 * marqué terminé qu'après une écriture complète et vérifiée. Aucune heuristique
 * « premiers octets non nuls » n'est utilisée, car elle masquait des chunks
 * corrompus. Le SHA-256 final est vérifié avant toute installation. */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const dns = require('dns');

const ROOT = path.resolve(__dirname, '..');
const MANIFEST = JSON.parse(fs.readFileSync(path.join(__dirname, 'qwen-manifest.json'), 'utf8'));
const ITEM = MANIFEST.expected.find((x) => x.canonicalName === 'model.safetensors');
const URL_Q = MANIFEST.source + '/resolve/main/model.safetensors';
const FILE = path.join(ROOT, MANIFEST.downloadDir, ITEM.downloadName);
const STATE = FILE + '.chunks.json';
const CHUNK = Number(process.env.IDM_DL_CHUNK || 8 * 1024 * 1024);
const SIZE = ITEM.size;
const TOTAL = Math.ceil(SIZE / CHUNK);
const WORKERS = Math.max(1, Number(process.env.IDM_DL_WORKERS || 6));
const RETRIES = Math.max(1, Number(process.env.IDM_DL_RETRIES || 10));
const DELAY_MS = Math.max(100, Number(process.env.IDM_DL_DELAY || 500));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const resolver = new dns.Resolver();
resolver.setServers(['8.8.8.8', '1.1.1.1', '1.0.0.1']);
const DNS_TTL = 10 * 60 * 1000;
const dnsCache = new Map();

function resolveHost(host) {
  const cached = dnsCache.get(host);
  if (cached && Date.now() - cached.at < DNS_TTL) return Promise.resolve(cached.ip);
  return new Promise((resolve, reject) => {
    resolver.resolve4(host, (err, addresses) => {
      if (err) return reject(err);
      const ip = addresses[0];
      dnsCache.set(host, { ip, at: Date.now() });
      resolve(ip);
    });
  });
}

function httpsGet(url, range, depth) {
  depth = depth || 0;
  if (depth > 6) return Promise.reject(new Error('too many redirects'));
  const target = new URL(url);
  return resolveHost(target.hostname).then((ip) => new Promise((resolve, reject) => {
    const req = https.request({
      host: ip, port: 443, path: target.pathname + target.search, method: 'GET',
      headers: {
        Host: target.hostname,
        Range: range,
        'Accept-Encoding': 'identity',
        'User-Agent': 'Mozilla/5.0 (IDIMEPS local model fetch)',
      },
      servername: target.hostname, rejectUnauthorized: true,
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        return resolve(httpsGet(next, range, depth + 1));
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        if (res.statusCode !== 206) return reject(new Error('HTTP ' + res.statusCode));
        const expected = range.replace('bytes=', 'bytes ');
        if (!String(res.headers['content-range'] || '').startsWith(expected + '/')) {
          return reject(new Error('range ' + res.headers['content-range']));
        }
        resolve(buf);
      });
    });
    req.on('error', reject);
    req.setTimeout(120000, () => req.destroy(new Error('timeout')));
    req.end();
  }));
}

fs.mkdirSync(path.dirname(FILE), { recursive: true });

function loadState() {
  try {
    const parsed = JSON.parse(fs.readFileSync(STATE, 'utf8'));
    if (parsed.size === SIZE && parsed.chunk === CHUNK && parsed.total === TOTAL) {
      return new Set(Array.isArray(parsed.done) ? parsed.done : []);
    }
  } catch (e) { /* état absent ou illisible */ }
  return null;
}

function saveState(done) {
  const body = JSON.stringify({ size: SIZE, chunk: CHUNK, total: TOTAL, done: Array.from(done).sort((a, b) => a - b) });
  const tmp = STATE + '.tmp';
  fs.writeFileSync(tmp, body);
  fs.renameSync(tmp, STATE);
}

function resetFile() {
  const fd = fs.openSync(FILE, 'w');
  try { fs.ftruncateSync(fd, SIZE); } finally { fs.closeSync(fd); }
}

let doneSet = loadState();
if (!doneSet) {
  /* Nouvel état : on repart d'un fichier entièrement nul pour ne jamais
   * réutiliser des chunks dont l'intégrité n'est pas prouvée. */
  resetFile();
  doneSet = new Set();
  saveState(doneSet);
}

async function getRange(start, end) {
  const range = `bytes=${start}-${end}`;
  const buf = await httpsGet(URL_Q, range, 0);
  if (buf.length !== end - start + 1) throw new Error('short ' + buf.length);
  return buf;
}

function writeChunk(i, buf) {
  const fd = fs.openSync(FILE, 'r+');
  try { fs.writeSync(fd, buf, 0, buf.length, i * CHUNK); } finally { fs.closeSync(fd); }
}

(async () => {
  const need = [];
  for (let i = 0; i < TOTAL; i++) if (!doneSet.has(i)) need.push(i);
  console.log(`[IDM-DL] ${need.length}/${TOTAL} chunks à télécharger (chunk=${Math.round(CHUNK / 1024 / 1024)} Mo, workers=${WORKERS})`);
  let next = 0, done = 0;
  const failures = [];
  async function worker() {
    while (true) {
      if (next >= need.length) return;
      const i = need[next++];
      const start = i * CHUNK;
      const end = Math.min(SIZE - 1, start + CHUNK - 1);
      let ok = false;
      for (let a = 0; a < RETRIES && !ok; a++) {
        try {
          writeChunk(i, await getRange(start, end));
          doneSet.add(i);
          ok = true;
        } catch (e) {
          if (a === RETRIES - 1) failures.push({ i, error: String(e) });
          else await sleep(Math.min(DELAY_MS * (a + 1), 8000));
        }
      }
      if (ok) {
        done++;
        if (done % 5 === 0 || done === need.length) saveState(doneSet);
        if (done % 5 === 0 || done === need.length) console.log(`[IDM-DL] ${done}/${need.length}`);
      }
    }
  }
  await Promise.all(Array.from({ length: WORKERS }, worker));
  saveState(doneSet);
  console.log(`[IDM-DL] terminé: ${done}/${need.length}, échecs=${failures.length}`);
  if (failures.length) { console.error(failures.slice(0, 20)); process.exitCode = 2; return; }
  if (doneSet.size !== TOTAL) { console.error('[IDM-DL] chunks manquants — relancer'); process.exitCode = 2; return; }
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(FILE, 'r');
  const buf = Buffer.alloc(4 * 1024 * 1024);
  let bytes = 0;
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) { hash.update(buf.subarray(0, n)); bytes += n; }
  } finally { fs.closeSync(fd); }
  const actual = hash.digest('hex');
  console.log(`[IDM-DL] taille=${bytes} sha256=${actual}`);
  console.log(`[IDM-DL] attendu=${ITEM.sha256}`);
  if (bytes !== SIZE || actual !== ITEM.sha256.toLowerCase()) {
    console.error('[IDM-DL] HASH INVALIDE — état supprimé, relancer un téléchargement complet');
    try { fs.unlinkSync(STATE); } catch (e) { /* déjà absent */ }
    process.exitCode = 3;
  } else {
    console.log('[IDM-DL] HASH VALIDE — prêt pour installation');
  }
})().catch((e) => { console.error('[IDM-DL] erreur fatale', e); process.exitCode = 1; });
