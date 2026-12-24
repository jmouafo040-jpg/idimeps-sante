/* IDIMEPS-Santé — Proxy local de téléchargement des artefacts IA
   Le navigateur récupère les fichiers distants (CORS autorisé) et les écrit
   par morceaux sur ce serveur local, car le shell n'a pas d'accès Internet. */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'ai', 'models', 'downloads');
const PORT = Number(process.env.IDM_DOWNLOAD_PORT || 4175);
const HOST = '127.0.0.1';

fs.mkdirSync(OUT_DIR, { recursive: true });

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-IDM-Name, X-IDM-Offset, X-IDM-Size');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
}

function safeName(name) {
  return path.basename(String(name || '')).replace(/[^a-zA-Z0-9._-]/g, '_');
}

function target(name) {
  const safe = safeName(name);
  if (!safe || safe === '.' || safe === '..') return null;
  return path.join(OUT_DIR, safe);
}

const progress = Object.create(null);

const server = http.createServer(function (req, res) {
  cors(res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  const url = new URL(req.url, 'http://' + HOST);

  if (req.method === 'GET' && url.pathname === '/progress') {
    const name = safeName(url.searchParams.get('name'));
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true, name: name, progress: progress[name] || { bytes: 0, chunks: 0 } }));
  }

  if (req.method === 'GET' && url.pathname === '/status') {
    const file = target(url.searchParams.get('name'));
    if (!file) {
      res.writeHead(400);
      return res.end(JSON.stringify({ ok: false, error: 'Nom invalide' }));
    }
    let size = 0;
    try { size = fs.statSync(file).size; } catch (e) { size = 0; }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true, name: path.basename(file), size: size }));
  }

  if (req.method === 'POST' && url.pathname === '/chunk') {
    const name = req.headers['x-idm-name'] || url.searchParams.get('name');
    const offset = Number(req.headers['x-idm-offset'] || url.searchParams.get('offset') || 0);
    const file = target(name);
    if (!file || !Number.isInteger(offset) || offset < 0) {
      res.writeHead(400);
      return res.end(JSON.stringify({ ok: false, error: 'Paramètres invalides' }));
    }
    const chunks = [];
    req.on('data', function (chunk) { chunks.push(chunk); });
    req.on('end', function () {
      const body = Buffer.concat(chunks);
      const fd = fs.openSync(file, 'r+');
      try {
        fs.writeSync(fd, body, 0, body.length, offset);
      } finally {
        fs.closeSync(fd);
      }
      const key = path.basename(file);
      if (!progress[key]) progress[key] = { bytes: 0, chunks: 0, lastOffset: -1, updatedAt: 0 };
      progress[key].bytes += body.length;
      progress[key].chunks += 1;
      progress[key].lastOffset = offset;
      progress[key].updatedAt = Date.now();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, name: key, offset: offset, bytes: body.length }));
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/init') {
    const name = req.headers['x-idm-name'] || url.searchParams.get('name');
    const size = Number(req.headers['x-idm-size'] || url.searchParams.get('size') || 0);
    const file = target(name);
    if (!file || !Number.isInteger(size) || size < 0) {
      res.writeHead(400);
      return res.end(JSON.stringify({ ok: false, error: 'Paramètres invalides' }));
    }
    const fd = fs.openSync(file, 'w');
    try { if (size > 0) fs.ftruncateSync(fd, size); }
    finally { fs.closeSync(fd); }
    progress[path.basename(file)] = { bytes: 0, chunks: 0, lastOffset: -1, updatedAt: Date.now() };
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, name: path.basename(file), size: size }));
  } else {
    res.writeHead(404);
    res.end();
  }
});

server.listen(PORT, HOST, function () {
  console.log('[IDIMEPS] Proxy de téléchargement IA prêt sur http://' + HOST + ':' + PORT);
});
