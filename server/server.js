/* IDIMEPS-Santé — Serveur statique + API de paiement sans dépendance */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');

/* Chargement minimal de .env (aucune dépendance requise) */
(function loadEnv() {
  var file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach(function (line) {
    var trimmed = line.trim();
    if (!trimmed || trimmed.charAt(0) === '#') return;
    var idx = trimmed.indexOf('=');
    if (idx <= 0) return;
    var key = trimmed.slice(0, idx).trim();
    var value = trimmed.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
    if (!process.env[key]) process.env[key] = value;
  });
})();

const store = require('./store.js');
const providers = require('./providers.js');
const billing = require('../shared/billing.js');

const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.md': 'text/markdown; charset=utf-8'
};

function send(res, status, body, type) {
  res.writeHead(status, {
    'Content-Type': type || 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Stripe-Signature, Verif-Hash, X-Webhook-Secret, X-Merchant-Id',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
  });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function json(res, status, data) { send(res, status, data, 'application/json; charset=utf-8'); }
function fail(res, status, message, extra) { json(res, status, Object.assign({ ok: false, error: message }, extra || {})); }

function readBody(req) {
  return new Promise(function (resolve, reject) {
    var chunks = [], size = 0;
    req.on('data', function (chunk) {
      size += chunk.length;
      if (size > 1024 * 1024) { reject(new Error('Requête trop volumineuse')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', function () { resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', reject);
  });
}

async function readJson(req) {
  const raw = await readBody(req);
  if (!raw.trim()) return {};
  try { return JSON.parse(raw); } catch (e) { throw new Error('Corps JSON invalide'); }
}

function esc(value) {
  return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function money(value, currency) {
  try {
    return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: currency || 'XAF', maximumFractionDigits: currency === 'XAF' ? 0 : 2 }).format(Number(value) || 0);
  } catch (e) {
    return (Number(value) || 0) + ' ' + (currency || 'XAF');
  }
}

function activeSubscription(db, userId) {
  if (!userId) return null;
  var list = db.subscriptions[userId] || [];
  var now = Date.now();
  return list.slice().sort(function (a, b) { return new Date(b.expiresAt) - new Date(a.expiresAt); })
    .find(function (s) { return s.status === 'active' && new Date(s.expiresAt).getTime() > now; }) || null;
}

function grantSubscription(db, session) {
  if (!session.userId || !session.planId) return null;
  var plan = billing.planById(session.planId);
  if (!plan) return null;
  var list = db.subscriptions[session.userId] || (db.subscriptions[session.userId] = []);
  var existing = activeSubscription(db, session.userId);
  var start = existing && new Date(existing.expiresAt).getTime() > Date.now() ? new Date(existing.expiresAt) : new Date();
  var expires = new Date(start.getTime() + plan.days * 86400000);
  var sub = {
    id: 'SUB-' + crypto.randomBytes(4).toString('hex').toUpperCase(),
    planId: plan.id,
    planName: plan.name,
    status: 'active',
    startedAt: new Date().toISOString(),
    expiresAt: expires.toISOString(),
    sessionId: session.id,
    amount: session.amount,
    currency: session.currency
  };
  list.unshift(sub);
  return sub;
}

function sessionView(s) {
  if (!s) return null;
  return {
    id: s.id, ref: s.ref, kind: s.kind, provider: s.provider, status: s.status,
    amount: s.amount, currency: s.currency, total: s.total, fees: s.fees,
    rate: s.rate, netAmount: s.netAmount, premiumApplied: s.premiumApplied,
    planId: s.planId, userId: s.userId, memberId: s.memberId,
    checkoutUrl: s.checkoutUrl, providerRef: s.providerRef,
    pendingApproval: !!s.pendingApproval,
    description: s.description, createdAt: s.createdAt, paidAt: s.paidAt || null,
    expiresAt: s.expiresAt
  };
}

function buildSession(input, db, cfg) {
  var kind = ['contribution', 'diaspora', 'premium'].indexOf(input.kind) >= 0 ? input.kind : 'contribution';
  var provider = String(input.provider || 'sandbox').toLowerCase();
  var allowed = providers.list(cfg).some(function (p) { return p.id === provider && p.enabled; });
  if (!allowed) throw new Error('Fournisseur de paiement indisponible');

  var premium = kind !== 'premium' && !!activeSubscription(db, input.userId);
  var plan = kind === 'premium' ? billing.planById(input.planId) : null;
  if (kind === 'premium' && !plan) throw new Error('Formule Premium introuvable');

  var amount = plan ? Number(plan.amount) : Number(input.amount);
  if (!amount || amount <= 0) throw new Error('Le montant doit être supérieur à zéro');
  var currency = plan ? plan.currency : String(input.currency || 'XAF').toUpperCase();
  var calc = billing.compute(kind, amount, premium);

  var counter = store.nextSessionNumber(db);
  var now = new Date();
  return {
    id: 'PS-' + now.getFullYear() + '-' + String(counter).padStart(5, '0'),
    ref: 'PAY-' + now.getFullYear() + '-' + String(100 + counter),
    kind: kind,
    provider: provider,
    status: 'pending',
    amount: amount,
    currency: currency,
    total: calc.total,
    fees: calc.fee,
    rate: calc.rate,
    netAmount: calc.net,
    premiumApplied: premium,
    planId: plan ? plan.id : null,
    userId: input.userId || null,
    memberId: input.memberId || null,
    customer: {
      name: input.customerName || 'Membre IDIMEPS',
      email: input.customerEmail || '',
      phone: input.customerPhone || ''
    },
    description: plan ? plan.name : (input.description || 'Paiement IDIMEPS-Santé'),
    metadata: input.metadata || {},
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 30 * 60000).toISOString(),
    checkoutUrl: '',
    providerRef: ''
  };
}

function applyPayment(db, session, status, providerRef) {
  if (!session || session.status === 'paid') return { changed: false, subscription: null };
  session.status = status;
  if (providerRef) session.providerRef = providerRef;
  if (status === 'paid') {
    session.paidAt = new Date().toISOString();
  }
  var sub = status === 'paid' && session.kind === 'premium' ? grantSubscription(db, session) : null;
  return { changed: true, subscription: sub };
}

function proxyToAi(req, res, targetPath) {
  return new Promise(function (resolve) {
    var body = [];
    req.on('data', function (chunk) { body.push(chunk); });
    req.on('end', function () {
      var payload = Buffer.concat(body);
      var options = {
        hostname: process.env.IDM_AI_HOST || '127.0.0.1',
        port: Number(process.env.IDM_AI_PORT || 4176),
        path: targetPath,
        method: req.method,
        headers: {
          'Content-Type': req.headers['content-type'] || 'application/json',
          'Content-Length': payload.length
        },
        timeout: 300000
      };
      var proxyReq = http.request(options, function (proxyRes) {
        var chunks = [];
        proxyRes.on('data', function (c) { chunks.push(c); });
        proxyRes.on('end', function () {
          var out = Buffer.concat(chunks);
          var contentType = proxyRes.headers['content-type'] || 'application/json; charset=utf-8';
          res.writeHead(proxyRes.statusCode || 502, {
            'Content-Type': contentType,
            'Content-Length': out.length,
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store'
          });
          res.end(out);
          resolve();
        });
      });
      proxyReq.on('timeout', function () { proxyReq.destroy(new Error('timeout')); });
      proxyReq.on('error', function (e) {
        fail(res, 502, 'Service IA indisponible: ' + e.message);
        resolve();
      });
      if (payload.length) proxyReq.write(payload);
      proxyReq.end();
    });
    req.on('error', function (e) { fail(res, 400, 'Requete invalide: ' + e.message); resolve(); });
  });
}

function proxyToPhp(req, res, scope) {
  var dbUrl = process.env.IDM_DB_URL || 'http://127.0.0.1/idimeps-sante/api/state.php';
  var target;
  try {
    target = new URL(dbUrl);
  } catch (e) {
    return fail(res, 502, 'URL MySQL invalide');
  }
  target.searchParams.set('scope', scope);
  return new Promise(function (resolve) {
    var body = [];
    req.on('data', function (chunk) { body.push(chunk); });
    req.on('end', function () {
      var payload = Buffer.concat(body);
      var headers = {
        'X-IDM-Server-Key': process.env.IDM_DB_KEY || 'idimeps-node-bridge',
        'Content-Length': payload.length
      };
      if (payload.length) headers['Content-Type'] = req.headers['content-type'] || 'application/json';
      var options = {
        hostname: target.hostname,
        port: target.port || 80,
        path: target.pathname + target.search,
        method: req.method,
        headers: headers,
        timeout: 20000
      };
      var proxyReq = http.request(options, function (proxyRes) {
        var chunks = [];
        proxyRes.on('data', function (c) { chunks.push(c); });
        proxyRes.on('end', function () {
          var out = Buffer.concat(chunks);
          res.writeHead(proxyRes.statusCode || 502, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Length': out.length,
            'Cache-Control': 'no-store'
          });
          res.end(out);
          resolve();
        });
      });
      proxyReq.on('timeout', function () { proxyReq.destroy(new Error('timeout')); });
      proxyReq.on('error', function (e) {
        fail(res, 502, 'Service MySQL indisponible: ' + e.message);
        resolve();
      });
      if (payload.length) proxyReq.write(payload);
      proxyReq.end();
    });
    req.on('error', function (e) { fail(res, 400, 'Requête invalide: ' + e.message); resolve(); });
  });
}

async function handleApi(req, res, url, cfg) {
  const pathname = url.pathname;

  // Proxy assistant IA local (meme origine) pour hebergement mono-port.
  if (pathname === '/api/ai/ask' && req.method === 'POST') return proxyToAi(req, res, '/ask');
  if (pathname === '/api/ai/health' && req.method === 'GET') return proxyToAi(req, res, '/health');
  if (pathname === '/api/ai/assess' && req.method === 'POST') return proxyToAi(req, res, '/assess');

  // Proxy de l'API PHP/MySQL locale (même origine) pour déploiement cloud.
  if (pathname === '/api/db' && (req.method === 'GET' || req.method === 'POST')) {
    var scope = url.searchParams.get('scope') || 'app';
    // Seul le canal navigateur est exposé : payments et trace restent serveur-à-serveur.
    if (scope !== 'app') return fail(res, 403, 'Canal réservé au serveur');
    return proxyToPhp(req, res, scope);
  }

  if (pathname === '/api/health' && req.method === 'GET') {
    return json(res, 200, { ok: true, service: 'idimeps-payments', mode: cfg.mode, time: new Date().toISOString() });
  }

  if (pathname === '/api/config' && req.method === 'GET') {
    return json(res, 200, {
      ok: true,
      mode: cfg.mode,
      sandbox: cfg.mode === 'sandbox',
      currency: 'XAF',
      providers: providers.list(cfg),
      fees: {
        contribution: { standard: billing.FEES.contribution.standard, premium: billing.FEES.contribution.premium },
        diaspora: { standard: billing.FEES.diaspora.standard, premium: billing.FEES.diaspora.premium }
      },
      plans: billing.PLANS,
      note: cfg.mode === 'sandbox' ? 'Mode sandbox : aucun montant réel n’est débité.' : 'Mode live : les paiements sont traités par l’opérateur sélectionné.'
    });
  }

  if (pathname === '/api/checkout' && req.method === 'POST') {
    const input = await readJson(req);
    const result = store.update(function (db) {
      var session = buildSession(input, db, cfg);
      db.sessions[session.id] = session;
      return { session: session, db: db };
    });
    try {
      const payment = await providers.create(result.session, cfg);
      store.update(function (db) {
        var s = db.sessions[result.session.id];
        s.checkoutUrl = payment.checkoutUrl || '';
        s.providerRef = payment.providerRef || '';
        s.sandbox = !!payment.sandbox;
        s.pendingApproval = !!payment.pendingApproval;
        if (payment.providerData) s.providerData = payment.providerData;
      });
      return json(res, 201, { ok: true, session: sessionView(Object.assign({}, result.session, payment)) });
    } catch (e) {
      store.update(function (db) { db.sessions[result.session.id].status = 'error'; });
      return fail(res, 502, e.message || 'Impossible de créer la session de paiement');
    }
  }

  var match = pathname.match(/^\/api\/checkout\/([^/]+)\/refresh$/);
  if (match && req.method === 'GET') {
    var refreshId = decodeURIComponent(match[1]);
    var refreshSession = store.read().sessions[refreshId];
    if (!refreshSession) return fail(res, 404, 'Session introuvable');
    if (refreshSession.status !== 'pending' || cfg.mode !== 'live' || ['orange', 'mtn'].indexOf(refreshSession.provider) < 0) {
      return json(res, 200, { ok: true, session: sessionView(refreshSession) });
    }
    try {
      var providerStatus = await providers.checkStatus(refreshSession, cfg);
      if (providerStatus && providerStatus.status !== 'pending') {
        var refreshed = store.update(function (db) {
          var current = db.sessions[refreshId];
          var applied = applyPayment(db, current, providerStatus.status, providerStatus.ref);
          return { session: sessionView(current), subscription: applied.subscription };
        });
        return json(res, 200, { ok: true, session: refreshed.session });
      }
      return json(res, 200, { ok: true, session: sessionView(refreshSession), providerStatus: providerStatus && providerStatus.rawStatus || 'PENDING' });
    } catch (e) {
      return fail(res, 502, e.message || 'Impossible de vérifier le statut auprès du fournisseur.');
    }
  }

  match = pathname.match(/^\/api\/checkout\/([^/]+)$/);
  if (match && req.method === 'GET') {
    var session = store.read().sessions[decodeURIComponent(match[1])];
    if (!session) return fail(res, 404, 'Session introuvable');
    return json(res, 200, { ok: true, session: sessionView(session) });
  }

  match = pathname.match(/^\/api\/checkout\/([^/]+)\/confirm$/);
  if (match && req.method === 'POST') {
    var id = decodeURIComponent(match[1]);
    if (cfg.mode !== 'sandbox') return fail(res, 403, 'La confirmation manuelle est réservée au sandbox');
    var data = store.update(function (db) {
      var s = db.sessions[id];
      if (!s) return { missing: true };
      if (!s.sandbox && s.provider !== 'sandbox') return { forbidden: true };
      var applied = applyPayment(db, s, 'paid', 'SANDBOX-' + id);
      return { session: sessionView(s), subscription: applied.subscription };
    });
    if (data.missing) return fail(res, 404, 'Session introuvable');
    if (data.forbidden) return fail(res, 403, 'Confirmation indisponible pour ce fournisseur');
    return json(res, 200, { ok: true, session: data.session, subscription: data.subscription });
  }

  match = pathname.match(/^\/api\/checkout\/([^/]+)\/cancel$/);
  if (match && req.method === 'POST') {
    var cid = decodeURIComponent(match[1]);
    var cancelled = store.update(function (db) {
      var s = db.sessions[cid];
      if (!s) return null;
      if (s.status === 'pending') s.status = 'cancelled';
      return sessionView(s);
    });
    if (!cancelled) return fail(res, 404, 'Session introuvable');
    return json(res, 200, { ok: true, session: cancelled });
  }

  if (pathname === '/api/subscriptions' && req.method === 'GET') {
    var dbAll = store.read();
    var allSubs = {};
    Object.keys(dbAll.subscriptions).forEach(function (uid) {
      allSubs[uid] = activeSubscription(dbAll, uid) || dbAll.subscriptions[uid][0] || null;
    });
    return json(res, 200, { ok: true, subscriptions: allSubs });
  }

  match = pathname.match(/^\/api\/subscriptions\/([^/]+)$/);
  if (match && req.method === 'GET') {
    var userId = decodeURIComponent(match[1]);
    var db = store.read();
    return json(res, 200, {
      ok: true,
      active: activeSubscription(db, userId),
      history: (db.subscriptions[userId] || []).slice(0, 20)
    });
  }

  if (pathname === '/api/payments' && req.method === 'GET') {
    var sessions = Object.values(store.read().sessions).map(sessionView)
      .sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); });
    return json(res, 200, { ok: true, sessions: sessions });
  }

  match = pathname.match(/^\/api\/webhooks\/([^/]+)$/);
  if (match && req.method === 'POST') {
    var provider = decodeURIComponent(match[1]);
    var raw = await readBody(req);
    var event;
    try { event = providers.parseWebhook(provider, raw, req.headers, cfg); }
    catch (e) { return fail(res, 400, 'Webhook illisible'); }
    if (event && event.error) return fail(res, 401, event.error);
    if (!event) return json(res, 200, { ok: true, ignored: true });
    var currentSession = store.read().sessions[event.sessionId];
    if (!currentSession) return json(res, 200, { ok: true, ignored: true, reason: 'session inconnue' });
    if (provider === 'orange') {
      var expectedNotif = currentSession.providerData && currentSession.providerData.notifToken;
      if (!expectedNotif || !providers.safeEqual(event.notifToken, expectedNotif)) {
        return fail(res, 401, 'Jeton de notification Orange Money invalide');
      }
    }
    var verifiedStatus = event;
    if (['orange', 'mtn'].indexOf(provider) >= 0) {
      try {
        verifiedStatus = await providers.checkStatus(currentSession, cfg);
      } catch (e) {
        return fail(res, 502, 'Statut opérateur non vérifié ; aucun paiement enregistré.');
      }
      if (!verifiedStatus) return json(res, 200, { ok: true, ignored: true, reason: 'statut opérateur indisponible' });
    }
    var outcome = store.update(function (db) {
      db.webhookEvents.unshift({ provider: provider, event: { sessionId: event.sessionId, status: verifiedStatus.status, ref: verifiedStatus.ref || event.ref }, receivedAt: new Date().toISOString(), rawLength: raw.length });
      if (db.webhookEvents.length > 200) db.webhookEvents.length = 200;
      var s = db.sessions[event.sessionId];
      if (!s) return { unknown: true };
      var applied = applyPayment(db, s, verifiedStatus.status, verifiedStatus.ref || event.ref);
      return { session: sessionView(s), changed: applied.changed, subscription: applied.subscription };
    });
    if (outcome.unknown) return json(res, 200, { ok: true, ignored: true, reason: 'session inconnue' });
    return json(res, 200, { ok: true, session: outcome.session, changed: outcome.changed, subscription: outcome.subscription });
  }

  return fail(res, 404, 'Endpoint API introuvable');
}

function staticFile(pathname, res) {
  var rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  // Bloque les fichiers sensibles (secrets, backend, config).
  var blocked = /(^|[\\/])(\.env($|\.)|server[\\/]|scripts[\\/]|node_modules[\\/]|\.git([\\/]|$))/i.test(rel);
  if (blocked) return fail(res, 403, 'Acces refuse');
  var file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(ROOT)) return fail(res, 403, 'Acces refuse');
  fs.stat(file, function (err, stat) {
    if (err || !stat.isFile()) return fail(res, 404, 'Fichier introuvable');
    var ext = path.extname(file).toLowerCase();
    var body = fs.readFileSync(file);
    if (ext === '.html') {
      /* Marqueur injecté par le serveur Node : l'API DB et l'IA sont servies
       * en même origine (/api/db, /api/ai/*), quel que soit le port public. */
      var html = body.toString('utf8').replace('</head>', '<script>window.IDM_DEPLOY_HOSTED=1;</script></head>');
      body = Buffer.from(html, 'utf8');
    }
    send(res, 200, body, MIME[ext] || 'application/octet-stream');
  });
}

function checkoutPage(session, cfg) {
  return '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Paiement sécurisé · IDIMEPS-Santé</title><style>' +
    'body{margin:0;font-family:Inter,system-ui,-apple-system,Segoe UI,sans-serif;background:#f2f7f8;color:#123;display:grid;place-items:center;min-height:100vh;padding:20px}' +
    '.card{background:#fff;border-radius:20px;box-shadow:0 20px 60px rgba(8,55,58,.14);max-width:430px;width:100%;overflow:hidden}' +
    '.top{background:linear-gradient(135deg,#0a3438,#0f766e);color:#fff;padding:24px}.top small{opacity:.75;letter-spacing:.08em;text-transform:uppercase}.top h1{margin:8px 0 0;font-size:21px}' +
    '.body{padding:24px}.row{display:flex;justify-content:space-between;gap:16px;padding:11px 0;border-bottom:1px solid #e8eef3;font-size:14px}.row:last-of-type{border:0}' +
    '.total{font-size:20px;font-weight:800;color:#0f766e}.btn{width:100%;border:0;border-radius:12px;padding:14px;font-size:15px;font-weight:700;cursor:pointer;margin-top:16px}.primary{background:#0f766e;color:#fff}.ghost{background:#eef4f5;color:#0a3438}.note{font-size:12px;color:#64748b;text-align:center;margin-top:14px}' +
    '</style></head><body><div class="card"><div class="top"><small>IDIMEPS-Santé · Paiement sandbox</small><h1>' + esc(session.description) + '</h1></div>' +
    '<div class="body"><div class="row"><span>Référence</span><strong>' + esc(session.ref) + '</strong></div>' +
    '<div class="row"><span>Opérateur</span><strong>' + esc(cfg.mode === 'sandbox' ? session.provider : 'Paiement sécurisé') + '</strong></div>' +
    '<div class="row"><span>Montant</span><strong class="total">' + esc(money(session.total, session.currency)) + '</strong></div>' +
    '<div class="row"><span>Frais appliqués</span><strong>' + esc(money(session.fees, session.currency)) + '</strong></div>' +
    '<div class="row"><span>Crédité à la mutuelle</span><strong>' + esc(money(session.kind === 'diaspora' ? session.netAmount : session.netAmount, session.currency)) + '</strong></div>' +
    '<button class="btn primary" id="pay">✓ Simuler le paiement</button><button class="btn ghost" id="cancel">Annuler</button>' +
    '<p class="note">Aucun montant réel ne sera débité. Ceci est un environnement de démonstration.</p><p class="note" id="msg"></p></div></div>' +
    '<script>(function(){var id=' + JSON.stringify(session.id) + ';function post(status){try{if(window.parent&&window.parent!==window)window.parent.postMessage({type:"idimeps-payment",status:status,id:id},"*");else if(window.opener)window.opener.postMessage({type:"idimeps-payment",status:status,id:id},"*")}catch(e){}}' +
    'async function act(path,status){document.getElementById("msg").textContent="Traitement…";try{var r=await fetch(path,{method:"POST"});var d=await r.json();if(!d.ok)throw new Error(d.error||"Erreur");document.getElementById("msg").textContent=status==="paid"?"Paiement confirmé.":"Opération annulée.";post(status)}catch(e){document.getElementById("msg").textContent=e.message}}' +
    'document.getElementById("pay").onclick=function(){act("/api/checkout/"+encodeURIComponent(id)+"/confirm","paid")};document.getElementById("cancel").onclick=function(){act("/api/checkout/"+encodeURIComponent(id)+"/cancel","cancelled")};})();</script></body></html>';
}

function returnPage() {
  return '<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Retour de paiement</title><style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;background:#f2f7f8;color:#0a3438}.card{background:#fff;padding:32px;border-radius:18px;box-shadow:0 14px 40px rgba(8,55,58,.12);text-align:center}</style></head>' +
    '<body><div class="card"><h2>Retour de paiement</h2><p id="m">Veuillez patienter…</p></div><script>(function(){var q=new URLSearchParams(location.search);var ok=q.get("result")==="success";document.getElementById("m").textContent=ok?"Paiement confirmé chez l’opérateur. Vérification en cours…":"Paiement annulé.";try{if(window.parent&&window.parent!==window)window.parent.postMessage({type:"idimeps-payment-return",id:q.get("id"),status:ok?"success":"cancelled"},"*");else if(window.opener)window.opener.postMessage({type:"idimeps-payment-return",id:q.get("id"),status:ok?"success":"cancelled"},"*")}catch(e){}})();</script></body></html>';
}

const server = http.createServer(async function (req, res) {
  var cfg = providers.config();
  var url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  try {
    if (req.method === 'OPTIONS') return send(res, 204, '');
    if (url.pathname.indexOf('/api/') === 0) return await handleApi(req, res, url, cfg);

    var match = url.pathname.match(/^\/checkout\/([^/]+)$/);
    if (match && req.method === 'GET') {
      var s = store.read().sessions[decodeURIComponent(match[1])];
      if (!s) return fail(res, 404, 'Session introuvable');
      return send(res, 200, checkoutPage(sessionView(s), cfg), 'text/html; charset=utf-8');
    }
    if (url.pathname === '/payment/return' && req.method === 'GET') {
      return send(res, 200, returnPage(), 'text/html; charset=utf-8');
    }

    return staticFile(url.pathname, res);
  } catch (e) {
    console.error('[IDIMEPS]', e);
    return fail(res, 500, e.message || 'Erreur interne du serveur');
  }
});

server.listen(PORT, HOST, function () {
  var cfg = providers.config();
  console.log('IDIMEPS-Santé prêt sur http://' + HOST + ':' + PORT);
  console.log('Mode paiement : ' + cfg.mode.toUpperCase());
  console.log('API : http://' + HOST + ':' + PORT + '/api/config');
});
