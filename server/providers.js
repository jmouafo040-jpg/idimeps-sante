/* IDIMEPS-Santé — Adaptateurs de paiement (sandbox, Stripe, Flutterwave, Mobile Money) */
'use strict';

const crypto = require('crypto');
const billing = require('../shared/billing.js');

function env(name, fallback) {
  return process.env[name] || fallback || '';
}

function config() {
  return {
    mode: (env('PAYMENT_MODE', 'sandbox') === 'live' ? 'live' : 'sandbox'),
    publicBaseUrl: env('PUBLIC_BASE_URL', 'http://127.0.0.1:4173'),
    webhookSecret: env('PAYMENT_WEBHOOK_SECRET', 'idimeps-sandbox-webhook'),
    stripe: {
      secret: env('STRIPE_SECRET_KEY'),
      webhook: env('STRIPE_WEBHOOK_SECRET')
    },
    flutterwave: {
      secret: env('FLUTTERWAVE_SECRET_KEY'),
      webhook: env('FLUTTERWAVE_WEBHOOK_SECRET')
    },
    mobile: {
      orange: {
        label: 'Orange Money Cameroun',
        clientId: env('ORANGE_MONEY_CLIENT_ID'),
        clientSecret: env('ORANGE_MONEY_CLIENT_SECRET'),
        merchantKey: env('ORANGE_MONEY_MERCHANT_KEY'),
        apiBase: env('ORANGE_MONEY_API_BASE', 'https://api.orange.com'),
        apiPath: env('ORANGE_MONEY_API_PATH', 'orange-money-webpay/cm/v1'),
        currency: env('ORANGE_MONEY_CURRENCY', 'XAF'),
        webhook: env('ORANGE_MONEY_WEBHOOK_SECRET', env('MOBILE_MONEY_WEBHOOK_SECRET'))
      },
      mtn: {
        label: 'MTN MoMo Cameroun',
        apiUser: env('MTN_MOMO_API_USER'),
        apiKey: env('MTN_MOMO_API_KEY'),
        subscriptionKey: env('MTN_MOMO_SUBSCRIPTION_KEY'),
        apiBase: env('MTN_MOMO_API_BASE', 'https://sandbox.momodeveloper.mtn.com'),
        targetEnvironment: env('MTN_MOMO_TARGET_ENVIRONMENT', 'sandbox'),
        currency: env('MTN_MOMO_CURRENCY', 'XAF'),
        webhook: env('MTN_MOMO_WEBHOOK_SECRET', env('MOBILE_MONEY_WEBHOOK_SECRET'))
      },
      cmoney: { label: 'Camtel CMoney', url: env('CMONEY_API_URL'), key: env('CMONEY_API_KEY'), merchant: env('CMONEY_MERCHANT_ID'), webhook: env('MOBILE_MONEY_WEBHOOK_SECRET') }
    }
  };
}

function isConfigured(id, cfg) {
  if (id === 'sandbox') return true;
  if (id === 'stripe') return !!cfg.stripe.secret;
  if (id === 'flutterwave') return !!cfg.flutterwave.secret;
  if (id === 'orange') {
    var orange = cfg.mobile.orange;
    return !!(orange.clientId && orange.clientSecret && orange.merchantKey && orange.apiBase && orange.apiPath);
  }
  if (id === 'mtn') {
    var mtn = cfg.mobile.mtn;
    return !!(mtn.apiUser && mtn.apiKey && mtn.subscriptionKey && mtn.apiBase && mtn.targetEnvironment);
  }
  if (cfg.mobile[id]) {
    var m = cfg.mobile[id];
    return !!(m.url && m.key && m.merchant);
  }
  return false;
}

function list(cfg) {
  const all = [
    { id: 'sandbox', label: 'Sandbox IDIMEPS', methods: ['Simulation'], hint: 'Aucune clé requise' },
    { id: 'stripe', label: 'Stripe', methods: ['Carte bancaire'], hint: 'Cartes internationales' },
    { id: 'flutterwave', label: 'Flutterwave', methods: ['Carte', 'Mobile Money', 'Virement'], hint: 'Agrégateur multi-moyens' },
    { id: 'orange', label: 'Orange Money', methods: ['Mobile Money'], hint: 'Cameroun' },
    { id: 'mtn', label: 'MTN MoMo Cameroun', methods: ['Mobile Money'], hint: 'Cameroun' },
    { id: 'cmoney', label: 'Camtel CMoney', methods: ['Mobile Money'], hint: 'Cameroun' }
  ];
  return all.map(function (p) {
    return Object.assign({}, p, {
      enabled: cfg.mode === 'sandbox' || isConfigured(p.id, cfg),
      configured: isConfigured(p.id, cfg)
    });
  });
}

function baseUrls(cfg, session) {
  var base = cfg.publicBaseUrl.replace(/\/$/, '');
  return {
    success: base + '/payment/return?id=' + encodeURIComponent(session.id) + '&result=success',
    cancel: base + '/payment/return?id=' + encodeURIComponent(session.id) + '&result=cancel'
  };
}

async function create(session, cfg) {
  if (cfg.mode === 'sandbox' || session.provider === 'sandbox') {
    return {
      checkoutUrl: '/checkout/' + encodeURIComponent(session.id),
      providerRef: 'SANDBOX-' + session.id,
      sandbox: true
    };
  }

  if (!isConfigured(session.provider, cfg)) {
    throw new Error('Le fournisseur « ' + session.provider + ' » n’est pas configuré sur ce serveur.');
  }

  if (session.provider === 'stripe') return createStripe(session, cfg);
  if (session.provider === 'flutterwave') return createFlutterwave(session, cfg);
  if (session.provider === 'orange') return createOrangePayment(session, cfg);
  if (session.provider === 'mtn') return createMtnCollection(session, cfg);
  return createGenericMobileMoney(session, cfg);
}

async function postJson(url, body, headers) {
  const res = await fetch(url, {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {}),
    body: JSON.stringify(body)
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : {}; } catch (e) { data = { raw: text }; }
  if (!res.ok) throw new Error((data && (data.message || data.error || data.raw)) || ('Erreur HTTP ' + res.status));
  return data;
}

async function createStripe(session, cfg) {
  const urls = baseUrls(cfg, session);
  const form = new URLSearchParams();
  form.set('mode', 'payment');
  form.set('client_reference_id', session.id);
  form.set('customer_email', session.customer.email || '');
  form.set('customer_name', session.customer.name || 'Membre IDIMEPS');
  form.set('line_items[0][price_data][currency]', session.currency.toLowerCase());
  form.set('line_items[0][price_data][unit_amount]', String(Math.round(session.total)));
  form.set('line_items[0][price_data][product_data][name]', session.description || 'IDIMEPS-Santé');
  form.set('line_items[0][quantity]', '1');
  form.set('success_url', urls.success);
  form.set('cancel_url', urls.cancel);
  form.set('metadata[sessionId]', session.id);
  form.set('metadata[kind]', session.kind);
  form.set('metadata[userId]', session.userId || '');

  const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      'Authorization': 'Bearer ' + cfg.stripe.secret,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Idempotency-Key': session.id
    },
    body: form.toString()
  });
  const data = await res.json().catch(function () { return {}; });
  if (!res.ok) throw new Error(data.error && data.error.message ? data.error.message : 'Impossible de créer la session Stripe');
  return { checkoutUrl: data.url, providerRef: data.id, sandbox: false };
}

async function createFlutterwave(session, cfg) {
  const urls = baseUrls(cfg, session);
  const data = await postJson('https://api.flutterwave.com/v3/payments', {
    tx_ref: session.id,
    amount: session.total,
    currency: session.currency,
    redirect_url: urls.success,
    callback_url: urls.cancel,
    customer: { email: session.customer.email || '', name: session.customer.name || 'Membre IDIMEPS', phonenumber: session.customer.phone || '' },
    customizations: {
      title: 'IDIMEPS-Santé',
      description: session.description || 'Paiement sécurisé',
      logo: cfg.publicBaseUrl + '/assets/img/abiho-logo.jpeg'
    },
    meta: { sessionId: session.id, kind: session.kind, userId: session.userId || '' }
  }, { Authorization: 'Bearer ' + cfg.flutterwave.secret });
  if (data.status !== 'success' || !data.data || !data.data.link) {
    throw new Error(data.message || 'Impossible de créer la session Flutterwave');
  }
  return { checkoutUrl: data.data.link, providerRef: data.data.id || session.id, sandbox: false };
}

function apiUrl(base, path) {
  return String(base || '').replace(/\/+$/, '') + '/' + String(path || '').replace(/^\/+/, '');
}

function callbackUrl(cfg, provider) {
  return cfg.publicBaseUrl.replace(/\/$/, '') + '/api/webhooks/' + encodeURIComponent(provider);
}

function cameroonPhone(value) {
  var digits = String(value || '').replace(/[^0-9]/g, '');
  if (digits.indexOf('00237') === 0) digits = digits.slice(2);
  if (digits.indexOf('237') !== 0 && digits.length === 9) digits = '237' + digits;
  if (!/^237[2368][0-9]{8}$/.test(digits)) {
    throw new Error('Numéro Mobile Money invalide : indiquez un numéro camerounais au format +237XXXXXXXXX.');
  }
  return digits;
}

async function requestJson(url, options) {
  var opts = Object.assign({}, options || {});
  if (!opts.signal && typeof AbortSignal !== 'undefined' && AbortSignal.timeout) {
    opts.signal = AbortSignal.timeout(20000);
  }
  var res;
  try { res = await fetch(url, opts); }
  catch (e) {
    if (e && e.name === 'TimeoutError') throw new Error('Délai dépassé lors de la communication avec le fournisseur de paiement.');
    throw new Error('Fournisseur de paiement injoignable. Vérifiez la connexion serveur.');
  }
  var text = await res.text();
  var data = null;
  try { data = text ? JSON.parse(text) : {}; } catch (e) { data = { raw: text }; }
  if (!res.ok) {
    var message = data && (data.message || data.error || data.description || data.raw);
    throw new Error('Erreur fournisseur (' + res.status + ')' + (message ? ' : ' + String(message).slice(0, 240) : ''));
  }
  return { status: res.status, data: data, headers: res.headers };
}

var mtnTokens = Object.create(null);
async function mtnAccessToken(operator) {
  var cacheKey = operator.apiBase + '|' + operator.apiUser;
  var cached = mtnTokens[cacheKey];
  if (cached && cached.expiresAt > Date.now() + 30000) return cached.value;
  var result = await requestJson(apiUrl(operator.apiBase, 'collection/token/'), {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(operator.apiUser + ':' + operator.apiKey).toString('base64'),
      'Ocp-Apim-Subscription-Key': operator.subscriptionKey
    }
  });
  if (!result.data || !result.data.access_token) throw new Error('MTN MoMo n’a pas retourné de jeton d’accès.');
  var expires = Math.max(60, Number(result.data.expires_in) || 3600);
  mtnTokens[cacheKey] = { value: result.data.access_token, expiresAt: Date.now() + expires * 1000 };
  return result.data.access_token;
}

var orangeTokens = Object.create(null);
async function orangeAccessToken(operator) {
  var cacheKey = operator.apiBase + '|' + operator.clientId;
  var cached = orangeTokens[cacheKey];
  if (cached && cached.expiresAt > Date.now() + 30000) return cached.value;
  var body = new URLSearchParams({ grant_type: 'client_credentials' });
  var result = await requestJson(apiUrl(operator.apiBase, 'oauth/v3/token'), {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(operator.clientId + ':' + operator.clientSecret).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json'
    },
    body: body.toString()
  });
  if (!result.data || !result.data.access_token) throw new Error('Orange Money n’a pas retourné de jeton d’accès.');
  var expires = Math.max(60, Number(result.data.expires_in) || 3600);
  orangeTokens[cacheKey] = { value: result.data.access_token, expiresAt: Date.now() + expires * 1000 };
  return result.data.access_token;
}

function assertPublicHttps(cfg) {
  var parsed;
  try { parsed = new URL(cfg.publicBaseUrl); } catch (e) { throw new Error('PUBLIC_BASE_URL doit être une URL publique HTTPS pour les paiements opérateur.'); }
  if (parsed.protocol !== 'https:' || /^(localhost|127\\.|0\\.0\\.0\\.0|\\[::1\\])$/i.test(parsed.hostname)) {
    throw new Error('Configurez PUBLIC_BASE_URL avec votre domaine HTTPS public avant tout paiement réel.');
  }
}

async function createOrangePayment(session, cfg) {
  assertPublicHttps(cfg);
  var operator = cfg.mobile.orange;
  if (session.currency !== operator.currency) throw new Error('Orange Money Cameroun accepte uniquement la devise configurée (' + operator.currency + ').');
  var amount = Math.round(Number(session.total));
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Le montant Orange Money doit être un nombre entier positif.');
  var token = await orangeAccessToken(operator);
  var urls = baseUrls(cfg, session);
  var body = {
    merchant_key: operator.merchantKey,
    currency: operator.currency,
    order_id: session.id,
    amount: amount,
    return_url: urls.success,
    cancel_url: urls.cancel,
    notif_url: callbackUrl(cfg, 'orange'),
    lang: 'fr',
    reference: session.ref
  };
  var result = await requestJson(apiUrl(operator.apiBase, operator.apiPath + '/webpayment'), {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body)
  });
  var data = result.data || {};
  if (!data.payment_url || !data.pay_token || !data.notif_token) {
    throw new Error('Réponse Orange Money incomplète : URL/token de paiement manquant.');
  }
  return {
    checkoutUrl: data.payment_url,
    providerRef: data.pay_token,
    sandbox: false,
    providerData: { orderId: session.id, payToken: data.pay_token, notifToken: data.notif_token, amount: amount, currency: operator.currency }
  };
}

async function createMtnCollection(session, cfg) {
  assertPublicHttps(cfg);
  var operator = cfg.mobile.mtn;
  if (session.currency !== operator.currency) throw new Error('MTN MoMo Cameroun accepte uniquement la devise configurée (' + operator.currency + ').');
  var amount = Math.round(Number(session.total));
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Le montant MTN MoMo doit être un nombre entier positif.');
  var phone = cameroonPhone(session.customer.phone);
  var token = await mtnAccessToken(operator);
  var referenceId = crypto.randomUUID();
  var headers = {
    Authorization: 'Bearer ' + token,
    'X-Reference-Id': referenceId,
    'X-Target-Environment': operator.targetEnvironment,
    'Ocp-Apim-Subscription-Key': operator.subscriptionKey,
    'Content-Type': 'application/json',
    'X-Callback-Url': callbackUrl(cfg, 'mtn')
  };
  var data = {
    amount: String(amount),
    currency: operator.currency,
    externalId: session.id,
    payer: { partyIdType: 'MSISDN', partyId: phone },
    payerMessage: String(session.description || 'Paiement IDIMEPS-Santé').slice(0, 140),
    payeeNote: String(session.ref || session.id).slice(0, 140)
  };
  var result = await requestJson(apiUrl(operator.apiBase, 'collection/v1_0/requesttopay'), {
    method: 'POST', headers: headers, body: JSON.stringify(data)
  });
  if (result.status !== 202) throw new Error('MTN MoMo n’a pas accepté la demande de paiement.');
  return {
    checkoutUrl: '',
    providerRef: referenceId,
    sandbox: false,
    pendingApproval: true,
    providerData: { referenceId: referenceId, phone: phone, amount: amount, currency: operator.currency, externalId: session.id }
  };
}

async function createGenericMobileMoney(session, cfg) {
  var operator = cfg.mobile[session.provider];
  var urls = baseUrls(cfg, session);
  var data = await postJson(operator.url, {
    merchantId: operator.merchant,
    reference: session.id,
    amount: session.total,
    currency: session.currency,
    phone: session.customer.phone || '',
    email: session.customer.email || '',
    customerName: session.customer.name || 'Membre IDIMEPS',
    description: session.description || 'IDIMEPS-Santé',
    callbackUrl: urls.success.replace('result=success', 'result=webhook'),
    returnUrl: urls.success,
    cancelUrl: urls.cancel,
    metadata: { sessionId: session.id, kind: session.kind, userId: session.userId || '' }
  }, { Authorization: 'Bearer ' + operator.key, 'X-Merchant-Id': operator.merchant });
  var link = data.checkout_url || data.payment_url || data.authorization_url || (data.data && (data.data.link || data.data.checkout_url || data.data.payment_url));
  if (!link) throw new Error('Le fournisseur Mobile Money n’a pas renvoyé d’URL de paiement.');
  return { checkoutUrl: link, providerRef: data.reference || data.transactionId || session.id, sandbox: false };
}

function mapProviderStatus(value) {
  var status = String(value || '').toUpperCase();
  if (['SUCCESS', 'SUCCESSFUL', 'PAID', 'COMPLETED'].indexOf(status) >= 0) return 'paid';
  if (['FAILED', 'FAILURE', 'REJECTED', 'CANCELLED', 'CANCELED', 'EXPIRED', 'TIMEOUT'].indexOf(status) >= 0) return 'failed';
  return 'pending';
}

async function checkStatus(session, cfg) {
  if (!session || cfg.mode !== 'live') return null;
  if (session.provider === 'mtn') {
    var operator = cfg.mobile.mtn;
    var providerData = session.providerData || {};
    var ref = providerData.referenceId || session.providerRef;
    if (!ref) throw new Error('Référence MTN MoMo absente pour vérifier le statut.');
    var token = await mtnAccessToken(operator);
    var result = await requestJson(apiUrl(operator.apiBase, 'collection/v1_0/requesttopay/' + encodeURIComponent(ref)), {
      method: 'GET',
      headers: {
        Authorization: 'Bearer ' + token,
        'X-Target-Environment': operator.targetEnvironment,
        'Ocp-Apim-Subscription-Key': operator.subscriptionKey
      }
    });
    return { status: mapProviderStatus(result.data && result.data.status), ref: ref, rawStatus: result.data && result.data.status };
  }
  if (session.provider === 'orange') {
    var orange = cfg.mobile.orange;
    var data = session.providerData || {};
    if (!data.payToken || !data.orderId) throw new Error('Références Orange Money absentes pour vérifier le statut.');
    var accessToken = await orangeAccessToken(orange);
    var resultOrange = await requestJson(apiUrl(orange.apiBase, orange.apiPath + '/transactionstatus'), {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        merchant_key: orange.merchantKey,
        currency: data.currency || orange.currency,
        order_id: data.orderId,
        amount: Number(data.amount || session.total),
        pay_token: data.payToken
      })
    });
    return {
      status: mapProviderStatus(resultOrange.data && resultOrange.data.status),
      ref: resultOrange.data && (resultOrange.data.txnid || resultOrange.data.transaction_id) || data.payToken,
      rawStatus: resultOrange.data && resultOrange.data.status
    };
  }
  return null;
}

function safeEqual(a, b) {
  const aa = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  if (aa.length !== bb.length) return false;
  return crypto.timingSafeEqual(aa, bb);
}

function parseWebhook(provider, raw, headers, cfg) {
  if (provider === 'stripe') {
    const secret = cfg.stripe.webhook;
    if (!secret) return { error: 'Webhook Stripe non configuré' };
    const header = headers['stripe-signature'] || '';
    const parts = {};
    header.split(',').forEach(function (part) {
      const idx = part.indexOf('=');
      if (idx > 0) parts[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
    });
    const expected = crypto.createHmac('sha256', secret).update(parts.t + '.' + raw).digest('hex');
    if (!parts.t || !safeEqual(parts.v1, expected)) return { error: 'Signature Stripe invalide' };
    const event = JSON.parse(raw);
    const obj = event.data && event.data.object ? event.data.object : {};
    const sessionId = obj.metadata && obj.metadata.sessionId || obj.client_reference_id || null;
    if (!sessionId) return null;
    if (event.type === 'checkout.session.completed') return { sessionId: sessionId, status: 'paid', ref: obj.payment_intent || obj.id };
    if (event.type === 'checkout.session.expired') return { sessionId: sessionId, status: 'expired' };
    return null;
  }

  if (provider === 'flutterwave') {
    const secret = cfg.flutterwave.webhook;
    if (!secret || !safeEqual(headers['verif-hash'], secret)) return { error: 'Signature Flutterwave invalide' };
    const body = JSON.parse(raw);
    const data = body.data || {};
    const sessionId = data.meta && data.meta.sessionId || data.tx_ref || null;
    if (!sessionId) return null;
    const ok = String(data.status || '').toLowerCase() === 'successful';
    return { sessionId: sessionId, status: ok ? 'paid' : 'failed', ref: data.id || data.tx_ref };
  }

  if (provider === 'orange') {
    const body = JSON.parse(raw);
    const sessionId = body.order_id || body.orderId || body.sessionId;
    if (!sessionId) return null;
    return {
      sessionId: String(sessionId),
      notifToken: body.notif_token || body.notifToken || body.token || '',
      ref: body.txnid || body.transaction_id || body.pay_token || null,
      status: mapProviderStatus(body.status)
    };
  }

  if (provider === 'mtn') {
    const body = JSON.parse(raw);
    const data = body.data || body;
    const sessionId = data.externalId || data.external_id || data.sessionId || data.session_id;
    if (!sessionId) return null;
    return {
      sessionId: String(sessionId),
      ref: data.financialTransactionId || data.financial_transaction_id || data.referenceId || data.reference_id || null,
      status: mapProviderStatus(data.status)
    };
  }

  if (provider === 'cmoney') {
    const secret = cfg.mobile.cmoney.webhook;
    if (!secret || !safeEqual(headers['x-webhook-secret'], secret)) return { error: 'Signature Mobile Money invalide' };
    const body = JSON.parse(raw);
    const sessionId = body.sessionId || body.reference || body.tx_ref || (body.data && body.data.reference);
    if (!sessionId) return null;
    const status = String(body.status || (body.data && body.data.status) || '').toLowerCase();
    const ok = ['success', 'successful', 'paid', 'completed'].indexOf(status) >= 0;
    return { sessionId: sessionId, status: ok ? 'paid' : 'failed', ref: body.transactionId || body.reference || sessionId };
  }

  if (provider === 'sandbox') {
    if (!safeEqual(headers['x-webhook-secret'], cfg.webhookSecret)) return { error: 'Signature sandbox invalide' };
    const body = JSON.parse(raw);
    if (!body.sessionId) return null;
    return { sessionId: body.sessionId, status: body.status === 'paid' ? 'paid' : 'failed', ref: body.ref || null };
  }

  return { error: 'Fournisseur inconnu' };
}

module.exports = { config, list, isConfigured, create, checkStatus, parseWebhook, safeEqual, PLANS: billing.PLANS };
