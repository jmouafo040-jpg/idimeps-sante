/* IDIMEPS-Santé — Couche paiement côté navigateur (API serveur + repli sandbox) */
(function () {
  'use strict';
  var IDM = window.IDM, billing = window.IDM_BILLING;
  var $ = IDM.$, $$ = IDM.$$, esc = IDM.esc, fmt = IDM.fmt, ui = IDM.ui;
  var SESSION_KEY = 'idimeps_pay_sessions_v1';
  var PREMIUM_KEY = 'idimeps_premium_v1';

  var fallbackConfig = {
    ok: true,
    mode: 'sandbox',
    sandbox: true,
    currency: 'XAF',
    providers: [
      { id: 'sandbox', label: 'Sandbox IDIMEPS', methods: ['Simulation'], enabled: true, hint: 'Aucune clé requise' },
      { id: 'stripe', label: 'Stripe', methods: ['Carte bancaire'], enabled: true, hint: 'Simulation locale' },
      { id: 'flutterwave', label: 'Flutterwave', methods: ['Carte', 'Mobile Money'], enabled: true, hint: 'Simulation locale' },
      { id: 'orange', label: 'Orange Money', methods: ['Mobile Money'], enabled: true, hint: 'Simulation locale' },
      { id: 'mtn', label: 'MTN Moov Money', methods: ['Mobile Money'], enabled: true, hint: 'Simulation locale' },
      { id: 'cmoney', label: 'Camtel CMoney', methods: ['Mobile Money'], enabled: true, hint: 'Simulation locale' }
    ],
    fees: {
      contribution: { standard: billing.FEES.contribution.standard, premium: billing.FEES.contribution.premium },
      diaspora: { standard: billing.FEES.diaspora.standard, premium: billing.FEES.diaspora.premium }
    },
    plans: billing.PLANS,
    note: 'Mode sandbox local : aucun montant réel n’est débité.'
  };

  var cfg = null, ready = null, server = false;

  function apiUrl(path) { return IDM.apiUrl ? IDM.apiUrl(path) : path; }

  function init() {
    if (ready) return ready;
    ready = fetch(apiUrl('/api/health'), { cache: 'no-store' })
      .then(function (r) { return r.ok ? fetch(apiUrl('/api/config'), { cache: 'no-store' }) : null; })
      .then(function (r) { return r && r.ok ? r.json() : null; })
      .then(function (data) {
        if (data && data.ok) { cfg = data; server = true; }
        else cfg = fallbackConfig;
        return cfg;
      })
      .catch(function () { cfg = fallbackConfig; server = false; return cfg; });
    return ready;
  }

  function config() { return cfg || fallbackConfig; }
  function usingServer() { return server; }

  function readMap(key) {
    try { return JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch (e) { return {}; }
  }
  function writeMap(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {} }

  function premiumMap() { return readMap(PREMIUM_KEY); }
  function isPremium(userId) {
    if (!userId) return false;
    var entry = premiumMap()[userId];
    return !!(entry && new Date(entry.expiresAt).getTime() > Date.now());
  }
  function premiumInfo(userId) { return premiumMap()[userId] || null; }

  function setPremium(userId, subscription) {
    if (!userId || !subscription) return;
    var map = premiumMap();
    map[userId] = subscription;
    writeMap(PREMIUM_KEY, map);
  }

  function refreshPremium(userId) {
    if (!userId) return Promise.resolve(null);
    if (!server) return Promise.resolve(premiumInfo(userId));
    return fetch(apiUrl('/api/subscriptions/' + encodeURIComponent(userId)), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (data && data.active) setPremium(userId, data.active);
        return data ? data.active : null;
      })
      .catch(function () { return premiumInfo(userId); });
  }

  function feeFor(kind, amount, opts) {
    opts = opts || {};
    var premium = opts.premium === undefined ? isPremium(opts.userId) : !!opts.premium;
    return billing.compute(kind, amount, premium);
  }

  function localSessions() { return readMap(SESSION_KEY); }

  function allSessions() {
    var local = Object.keys(localSessions()).map(function (k) { return localSessions()[k]; });
    if (!server) return Promise.resolve(local);
    return fetch(apiUrl('/api/payments'), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) { return data && data.ok ? data.sessions : local; })
      .catch(function () { return local; });
  }

  function createLocal(payload) {
    var plan = payload.kind === 'premium' ? billing.planById(payload.planId) : null;
    if (payload.kind === 'premium' && !plan) throw new Error('Formule Premium introuvable');
    var premium = payload.kind !== 'premium' && isPremium(payload.userId);
    var amount = plan ? Number(plan.amount) : Number(payload.amount);
    if (!amount || amount <= 0) throw new Error('Le montant doit être supérieur à zéro');
    var calc = billing.compute(payload.kind, amount, premium);
    var id = 'PS-LOCAL-' + Date.now().toString(36).toUpperCase();
    var session = {
      id: id,
      ref: 'PAY-LOCAL-' + String(Object.keys(localSessions()).length + 1).padStart(3, '0'),
      kind: payload.kind,
      provider: payload.provider || 'sandbox',
      status: 'pending',
      amount: amount,
      currency: plan ? plan.currency : String(payload.currency || 'XAF').toUpperCase(),
      total: amount,
      fees: calc.fee,
      rate: calc.rate,
      netAmount: calc.net,
      premiumApplied: premium,
      planId: plan ? plan.id : null,
      userId: payload.userId || null,
      memberId: payload.memberId || null,
      customer: { name: payload.customerName || 'Membre IDIMEPS', email: payload.customerEmail || '' },
      description: plan ? plan.name : (payload.description || 'Paiement IDIMEPS-Santé'),
      checkoutUrl: null,
      providerRef: null,
      sandbox: true,
      local: true,
      createdAt: new Date().toISOString()
    };
    var sessions = localSessions();
    sessions[id] = session;
    writeMap(SESSION_KEY, sessions);
    return session;
  }

  function getLocal(id) { return localSessions()[id] || null; }
  function patchLocal(id, patch) {
    var sessions = localSessions();
    if (!sessions[id]) return null;
    sessions[id] = Object.assign(sessions[id], patch);
    writeMap(SESSION_KEY, sessions);
    return sessions[id];
  }

  function createSession(payload) {
    if (!server) return Promise.resolve(createLocal(payload));
    return fetch(apiUrl('/api/checkout'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function (r) {
      return r.json().then(function (data) {
        if (!r.ok || !data.ok) throw new Error(data.error || 'Impossible de lancer le paiement');
        return data.session;
      });
    });
  }

  function getSession(id) {
    if (!server) return Promise.resolve(getLocal(id));
    return fetch(apiUrl('/api/checkout/' + encodeURIComponent(id)), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) { return data && data.ok ? data.session : null; });
  }

  function refreshSession(id) {
    if (!server) return getSession(id);
    return fetch(apiUrl('/api/checkout/' + encodeURIComponent(id) + '/refresh'), { cache: 'no-store' })
      .then(function (r) {
        return r.json().then(function (data) {
          if (!r.ok || !data.ok) throw new Error(data.error || 'Vérification opérateur impossible');
          return data.session;
        });
      });
  }

  function confirmSandbox(id) {
    if (!server) {
      var s = patchLocal(id, { status: 'paid', paidAt: new Date().toISOString() });
      return Promise.resolve({ ok: true, session: s });
    }
    return fetch(apiUrl('/api/checkout/' + encodeURIComponent(id) + '/confirm'), { method: 'POST' })
      .then(function (r) { return r.json(); });
  }

  function cancelSession(id) {
    if (!server) {
      var s = patchLocal(id, { status: 'cancelled' });
      return Promise.resolve({ ok: true, session: s });
    }
    return fetch(apiUrl('/api/checkout/' + encodeURIComponent(id) + '/cancel'), { method: 'POST' })
      .then(function (r) { return r.json(); });
  }

  function pct(rate) { return (rate * 100).toFixed(rate * 100 < 1 ? 1 : 0).replace('.', ',') + ' %'; }
  function amount(value, currency) { return fmt.money(value, currency); }

  function summaryHtml(payload, providerId) {
    var calc = feeFor(payload.kind, payload.amount || 0, { userId: payload.userId, premium: payload.premium });
    var plan = payload.kind === 'premium' ? billing.planById(payload.planId) : null;
    var value = plan ? plan.amount : Number(payload.amount) || 0;
    var currency = plan ? plan.currency : (payload.currency || 'XAF');
    var rate = plan ? 0 : calc.rate;
    var credit = plan ? value : calc.net;
    return '<div class="pay-summary">' +
      '<div class="ts-row"><span>Opération</span><strong>' + esc(plan ? plan.name : (payload.description || 'Paiement')) + '</strong></div>' +
      '<div class="ts-row"><span>Montant</span><strong>' + amount(value, currency) + '</strong></div>' +
      '<div class="ts-row"><span>Frais ' + esc(rate === 0 ? 'offerts' : pct(rate)) + '</span><strong>' + amount(plan ? 0 : calc.fee, currency) + '</strong></div>' +
      '<div class="ts-row big"><span>' + (payload.kind === 'diaspora' ? 'Crédité à la mutuelle (avant conversion)' : 'Montant débité') + '</span><strong>' + amount(credit, currency) + '</strong></div>' +
      (payload.kind !== 'premium' && isPremium(payload.userId) ? '<div class="notice notice-ok mt-2"><span class="notice-icon">✓</span><div>Avantage Premium appliqué : vos frais sont réduits.</div></div>' : '') +
      (providerId ? '<div class="tiny muted mt-2">Opérateur : <strong>' + esc(providerLabel(providerId)) + '</strong></div>' : '') +
      '</div>';
  }

  function providerLabel(id) {
    var p = config().providers.find(function (x) { return x.id === id; });
    return p ? p.label : id;
  }

  function isLocalCheckout(session) {
    return !!(session && (session.local || session.sandbox || session.provider === 'sandbox' || (session.checkoutUrl && String(session.checkoutUrl).charAt(0) === '/')));
  }

  function renderStage(root, session, handlers) {
    var stage = $('#payStage', root);
    if (!stage) return;
    if (session.provider === 'mtn' && !isLocalCheckout(session)) {
      stage.innerHTML = '<div class="notice notice-info"><span class="notice-icon">i</span><div><strong>Demande MTN MoMo envoyée.</strong> Une demande d’approbation doit apparaître sur le numéro indiqué. Validez-la dans MoMo, puis revenez ici.</div></div>' +
        '<div class="pay-external"><h4>Session ' + esc(session.ref) + '</h4><p>' + amount(session.total, session.currency) + ' · MTN MoMo Cameroun</p>' +
        '<button class="btn btn-primary" id="payCheck">Vérifier le statut MTN MoMo</button></div>';
      $('#payCheck', root).addEventListener('click', handlers.check);
    } else if (isLocalCheckout(session)) {
      stage.innerHTML = '<div class="notice notice-info"><span class="notice-icon">i</span><div><strong>Session ' + esc(session.ref) + '</strong> créée en mode sandbox. Aucun montant réel ne sera débité.</div></div>' +
        '<div class="pay-sim"><div class="pay-sim-ic">✓</div><h4>Confirmer le paiement de ' + amount(session.total, session.currency) + '</h4>' +
        '<p>Cliquez sur « Simuler le paiement » pour finaliser l’opération et créditer le compte.</p>' +
        '<div class="pay-sim-actions"><button class="btn btn-primary" id="payConfirm">Simuler le paiement</button><button class="btn btn-ghost" id="payCancel">Annuler</button></div></div>';
      $('#payConfirm', root).addEventListener('click', handlers.confirm);
      $('#payCancel', root).addEventListener('click', handlers.cancel);
    } else {
      stage.innerHTML = '<div class="notice notice-info"><span class="notice-icon">i</span><div>Vous allez être redirigé vers <strong>' + esc(providerLabel(session.provider)) + '</strong>. Revenez ici après le paiement pour vérifier le statut.</div></div>' +
        '<div class="pay-external"><h4>Session ' + esc(session.ref) + '</h4><p>' + amount(session.total, session.currency) + ' · ' + esc(providerLabel(session.provider)) + '</p>' +
        '<a class="btn btn-primary" href="' + esc(session.checkoutUrl) + '" target="_blank" rel="noopener">Ouvrir la page de paiement ↗</a>' +
        '<button class="btn btn-ghost" id="payCheck">Vérifier le statut</button><button class="btn btn-ghost" id="payCancel">Annuler</button></div>';
      $('#payCheck', root).addEventListener('click', handlers.check);
      $('#payCancel', root).addEventListener('click', handlers.cancel);
    }
  }

  function checkout(payload) {
    return init().then(function () {
      return new Promise(function (resolve, reject) {
        var settled = false, session = null, poll = null, handle = null, messageHandler = null;
        var providers = config().providers.filter(function (p) { return p.enabled; });
        var preferred = payload.provider || (config().sandbox ? 'sandbox' : payload.kind === 'diaspora' ? 'stripe' : 'orange');
        var initial = '<div id="payStage">' +
          '<div class="notice notice-info"><span class="notice-icon">i</span><div>' + esc(config().note || 'Paiement sécurisé') + '</div></div>' +
          '<div class="form-grid"><div class="field col-span-2"><label>Opérateur de paiement</label><select class="select" id="payProvider">' +
          providers.map(function (p) { return '<option value="' + esc(p.id) + '" ' + (p.id === preferred ? 'selected' : '') + '>' + esc(p.label) + ' · ' + esc(p.methods.join(', ')) + (p.id === 'sandbox' ? ' · recommandé en démo' : '') + '</option>'; }).join('') +
          '</select></div></div>' + summaryHtml(payload, preferred) +
          '<div class="pay-actions"><button class="btn btn-primary" id="payStart">Continuer vers le paiement</button></div></div>';

        handle = ui.modal({
          title: payload.kind === 'premium' ? 'Activer Premium' : 'Paiement sécurisé',
          subtitle: session ? '' : 'Vérifiez le récapitulatif avant de continuer',
          size: 'wide', hideConfirm: true, cancelText: 'Fermer', content: initial,
          onOpen: function (root, close) {
            $$('[data-close]', root).forEach(function (n) { n.addEventListener('click', function () { finish('cancelled'); }); });
            $('#payProvider', root).addEventListener('change', function () {
              var wrap = document.createElement('div');
              wrap.innerHTML = summaryHtml(payload, this.value);
              var old = root.querySelector('.pay-summary');
              if (old) old.replaceWith(wrap.firstChild);
            });
            $('#payStart', root).addEventListener('click', function () {
              var btn = this;
              btn.disabled = true; btn.textContent = 'Création de la session…';
              var chosen = $('#payProvider', root).value;
              createSession(Object.assign({}, payload, { provider: chosen })).then(function (created) {
                session = created;
                renderStage(root, session, {
                  confirm: doConfirm, cancel: doCancel, check: doCheck
                });
                poll = setInterval(function () { getSession(session.id).then(evaluate); }, 1800);
              }).catch(function (e) {
                btn.disabled = false; btn.textContent = 'Continuer vers le paiement';
                ui.toast(e.message || 'Impossible de démarrer le paiement.', 'error', 'Paiement');
              });
            });

            function doConfirm() {
              confirmSandbox(session.id).then(function (data) {
                if (!data.ok) throw new Error(data.error || 'Confirmation impossible');
                evaluate(data.session);
              }).catch(function (e) { ui.toast(e.message, 'error', 'Paiement'); });
            }
            function doCancel() {
              cancelSession(session.id).then(function () { finish('cancelled'); });
            }
            function doCheck() {
              getSession(session.id).then(evaluate);
            }
            function onMessage(e) {
              if (!e || !e.data || e.data.id !== (session && session.id)) return;
              if (e.data.type === 'idimeps-payment' && e.data.status === 'paid') doConfirm();
              if (e.data.type === 'idimeps-payment' && e.data.status === 'cancelled') doCancel();
              if (e.data.type === 'idimeps-payment-return') doCheck();
            }
            messageHandler = onMessage;
            window.addEventListener('message', onMessage);
          }
        });

        function evaluate(latest) {
          if (settled || !latest) return;
          if (latest.status === 'paid') return finish('paid', latest);
          if (['cancelled', 'failed', 'expired', 'error'].indexOf(latest.status) >= 0) return finish('cancelled', latest);
        }
        function finish(status, latest) {
          if (settled) return;
          settled = true;
          if (poll) clearInterval(poll);
          if (messageHandler) window.removeEventListener('message', messageHandler);
          if (handle && handle.close) handle.close();
          var finalSession = latest || session;
          if (status === 'paid') {
            if (finalSession && finalSession.kind === 'premium') {
              setPremium(finalSession.userId, {
                id: finalSession.providerRef || finalSession.id,
                planId: finalSession.planId,
                planName: (billing.planById(finalSession.planId) || {}).name || 'Premium',
                status: 'active',
                startedAt: finalSession.paidAt || new Date().toISOString(),
                expiresAt: new Date(Date.now() + ((billing.planById(finalSession.planId) || {}).days || 30) * 86400000).toISOString(),
                sessionId: finalSession.id,
                amount: finalSession.amount,
                currency: finalSession.currency
              });
              refreshPremium(finalSession.userId);
            }
            resolve(finalSession);
          } else {
            reject(new Error('Paiement annulé ou non confirmé.'));
          }
        }
      });
    });
  }

  function subscribe(userId, planId, opts) {
    var plan = billing.planById(planId);
    if (!plan) return Promise.reject(new Error('Formule introuvable'));
    return checkout(Object.assign({
      kind: 'premium', userId: userId, planId: planId,
      description: plan.name, currency: plan.currency, provider: opts && opts.provider
    }, opts || {})).then(function (session) {
      return refreshPremium(userId).then(function () { return session; });
    });
  }

  function modeBlock(opts) {
    opts = opts || {};
    var premium = isPremium(opts.userId);
    var std = pct(billing.FEES[opts.kind || 'contribution'].standard);
    var red = pct(billing.FEES[opts.kind || 'contribution'].premium);
    return '<div class="pay-mode-box"><div class="pay-mode-head"><strong>Mode de tarification</strong>' +
      (premium ? '<span class="badge badge-purple">Premium actif</span>' : '<button type="button" class="link-btn" data-action="premium">Découvrir Premium →</button>') + '</div>' +
      '<div class="pay-mode-options">' +
      '<label class="pay-option ' + (premium ? 'locked' : '') + '"><input type="radio" name="' + (opts.name || 'payMode') + '" value="paid" ' + (premium ? 'disabled' : 'checked') + '><span><strong>Payant</strong><small>Frais standard ' + std + (premium ? ' · désactivé avec Premium' : '') + '</small></span></label>' +
      '<label class="pay-option ' + (!premium ? 'locked' : '') + '"><input type="radio" name="' + (opts.name || 'payMode') + '" value="premium" ' + (premium ? 'checked' : 'disabled') + '><span><strong>Premium</strong><small>Frais réduits ' + red + (premium ? '' : ' · abonnement requis') + '</small></span></label>' +
      '</div></div>';
  }

  function modeValue(root, name) {
    var el = root.querySelector('[name="' + (name || 'payMode') + '"]:checked');
    return el ? el.value : 'paid';
  }

  function allSubscriptions() {
    var local = premiumMap();
    if (!server) return Promise.resolve(local);
    return fetch(apiUrl('/api/subscriptions'), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        var merged = Object.assign({}, local, (data && data.subscriptions) || {});
        writeMap(PREMIUM_KEY, merged);
        return merged;
      })
      .catch(function () { return local; });
  }

  IDM.pay = {
    init: init, config: config, usingServer: usingServer,
    isPremium: isPremium, premiumInfo: premiumInfo, refreshPremium: refreshPremium,
    allPremiums: premiumMap, allSubscriptions: allSubscriptions, allSessions: allSessions,
    feeFor: feeFor, checkout: checkout, subscribe: subscribe,
    modeBlock: modeBlock, modeValue: modeValue,
    providers: function () { return config().providers.filter(function (p) { return p.enabled; }); },
    plans: function () { return config().plans; }
  };
})();
