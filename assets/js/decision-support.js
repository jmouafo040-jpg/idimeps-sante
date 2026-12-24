/* IDIMEPS-Santé — Analyse conseil (IA) et traçabilité immuable
 * L'IA est strictement consultative : elle ne valide jamais une demande et
 * n'exécute jamais un paiement. Seuls les actes humains sont autorisatifs. */
(function () {
  'use strict';
  var IDM = window.IDM = window.IDM || {};

  var DISCLAIMER = 'décision conseil — validation humaine requise';
  function t(key, fallback, vars) {
    return (IDM.tr && typeof IDM.tr === 'function') ? IDM.tr(key, fallback, vars) : fallback;
  }
  function alertText(key, fallback) { return t(key, fallback); }

  /* Les alertes produites par le service local sont en anglais et celles du
   * repli déterministe en français. On les associe à des clés i18n stables pour
   * que l'interface reste cohérente dans toutes les langues. Aucun texte
   * clinique n'est concerné : uniquement des messages de contrôle administratif. */
  var ALERT_KEYS = {
    'Analyse conseil reçue sans alerte détaillée.': 'ai.alerts.noDetails',
    'Soin potentiellement exclu au regard des règles.': 'ai.alerts.excludedCare',
    'Délai de carence non atteint.': 'ai.alerts.waitingPeriod',
    'Montant supérieur au plafond de couverture.': 'ai.alerts.aboveCeiling',
    'Aucune cotisation récente enregistrée.': 'ai.alerts.noRecentContribution',
    'Solde insuffisant au regard de l’estimation.': 'ai.alerts.insufficientBalance',
    'Pièces justificatives manquantes.': 'ai.alerts.missingDocuments',
    'Crédit-santé demandé : contrôle renforcé.': 'ai.alerts.creditNeed',
    'Facture nettement supérieure à l’estimation.': 'ai.alerts.invoiceVariance',
    'Contrôles locaux conformes.': 'ai.alerts.rulesOk',
    'Analyse IA indisponible : évaluation de repli appliquée.': 'ai.alerts.endpointUnavailable',
    'Amount is missing or invalid; manual check required.': 'ai.alerts.excessiveAmount',
    'Payment intent without a final provider invoice.': 'ai.alerts.invoiceRequired',
    'Payment intent without an authorization reference.': 'ai.alerts.missingAuthorization',
    'Provider identifier is missing.': 'ai.alerts.providerContractMissing',
    'Provider is not confirmed as a contracted partner.': 'ai.alerts.providerContractInvalid',
    'Possible duplicate request detected in history.': 'ai.alerts.duplicateRequest',
    'Approval and payment attributed to the same actor.': 'ai.alerts.separationOfRoles',
    'Cash-to-patient payment method is not allowed by demo rules.': 'ai.alerts.directPayment',
    'Urgent flag without an emergency document (draft rule).': 'ai.alerts.emergencyReferral'
  };
  function localizedAlert(text) {
    var message = String(text == null ? '' : text);
    var key = ALERT_KEYS[message];
    if (key) return t(key, message);
    if (/^Amount .* exceeds the demo ceiling/.test(message)) return t('ai.alerts.excessiveAmountDetail', message);
    if (/^Draft classifier unavailable/.test(message)) return t('ai.alerts.draftClassifierUnavailable', message);
    return message;
  }

  var TIMEOUT_MS = 3500;
  var AI_ENDPOINT = (function () {
    if (window.IDM_AI_ASSESS_URL) return String(window.IDM_AI_ASSESS_URL);
    if (window.IDM_AI_API_BASE) return String(window.IDM_AI_API_BASE).replace(/\/$/, '') + '/assess';
    var host = (location && location.protocol !== 'file:' && location.hostname) ? location.hostname : '127.0.0.1';
    if (window.IDM_DEPLOY_HOSTED) return location.origin + '/api/ai/assess';
    if (location && /\.github\.io$/i.test(location.hostname)) return location.origin + '/api/ai/assess';
    return 'http://' + host + ':4176/assess';
  })();

  /* ---------- utilitaires réseau ---------- */
  function stateApiBase() {
    if (window.IDM_DB_API) return String(window.IDM_DB_API);
    if (IDM.store && IDM.store.dbApi) return String(IDM.store.dbApi);
    if (location.protocol === 'file:') return 'http://127.0.0.1/idimeps-sante/api/state.php';
    if (window.IDM_DEPLOY_HOSTED) return location.origin + '/api/db';
    var loopback = ['127.0.0.1', 'localhost', ''].indexOf(location.hostname) >= 0;
    if (String(location.port) === '4173' && loopback) return 'http://127.0.0.1/idimeps-sante/api/state.php';
    var base = location.pathname.replace(/\/[^/]*$/, '').replace(/\/$/, '');
    return location.origin + base + '/api/state.php';
  }

  function traceUrl(extra) {
    var params = ['scope=trace'];
    Object.keys(extra || {}).forEach(function (key) {
      if (extra[key] != null && extra[key] !== '') {
        params.push(encodeURIComponent(key) + '=' + encodeURIComponent(extra[key]));
      }
    });
    return stateApiBase() + '?' + params.join('&');
  }

  function fetchJson(url, options, timeoutMs) {
    if (!window.fetch) return Promise.reject(new Error('fetch indisponible'));
    var opts = options || {};
    var controller = null, timer = null;
    if (typeof AbortController !== 'undefined') {
      try { controller = new AbortController(); opts.signal = controller.signal; }
      catch (e) { controller = null; }
    }
    var promise = fetch(url, opts).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    });
    if (controller) {
      timer = setTimeout(function () { controller.abort(); }, timeoutMs);
      return promise.then(function (value) { clearTimeout(timer); return value; }, function (err) { clearTimeout(timer); throw err; });
    }
    var timeout = new Promise(function (resolve, reject) {
      timer = setTimeout(function () { reject(new Error('délai dépassé')); }, timeoutMs);
    });
    return Promise.race([promise, timeout]).then(function (value) { clearTimeout(timer); return value; }, function (err) { clearTimeout(timer); throw err; });
  }

  /* ---------- réduction de confidentialité ---------- */
  function hashText(value) {
    var text = String(value == null ? '' : value);
    var hash = 0x811c9dc5;
    for (var i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = (hash * 0x01000193) >>> 0;
    }
    return ('00000000' + hash.toString(16)).slice(-8);
  }

  function localDb() {
    return (IDM.store && IDM.store.load) ? IDM.store.load() : {};
  }

  function findRequest(idOrRef) {
    if (!idOrRef) return null;
    var list = localDb().requests || [];
    return list.find(function (r) { return r.id === idOrRef || r.ref === idOrRef; }) || null;
  }

  function scrubText(text, request) {
    var out = String(text == null ? '' : text);
    if (request) {
      if (request.diagnosis) out = out.split(request.diagnosis).join('[diagnostic masqué]');
      if (request.patientName) out = out.split(request.patientName).join('[patient masqué]');
    }
    return out.slice(0, 160);
  }

  var TRACE_KEYS = {
    requestId: 1, requestRef: 1, ref: 1, providerId: 1, memberId: 1,
    authorizationRef: 1, paymentRef: 1, invoiceRef: 1, amount: 1, estimate: 1,
    invoiceAmount: 1, score: 1, recommendation: 1, outcome: 1, source: 1, stage: 1, status: 1,
    hasInvoice: 1, documentCount: 1, diagnosisHash: 1, eventType: 1, at: 1, date: 1,
    verified: 1, count: 1, reviewerId: 1, authorizerId: 1, executorId: 1
  };
  var CODE_KEYS = { reasonCodes: 1, codes: 1, flags: 1 };
  var NESTED_KEYS = { advisory: 1, payload: 1, meta: 1, trace: 1 };

  function sanitizePayload(input, request, depth) {
    var out = {};
    if (!input || typeof input !== 'object' || (depth || 0) > 3) return out;
    Object.keys(input).forEach(function (key) {
      var value = input[key];
      if (NESTED_KEYS[key] && value && typeof value === 'object') {
        var nested = sanitizePayload(value, request, (depth || 0) + 1);
        Object.keys(nested).forEach(function (n) { out[n] = nested[n]; });
        return;
      }
      if (CODE_KEYS[key]) {
        var rawCodes = Array.isArray(value) ? value : (value == null ? [] : [value]);
        out.reasonCodes = rawCodes.filter(function (x) { return typeof x === 'string'; })
          .slice(0, 12).map(function (x) { return scrubText(x, request).slice(0, 48); });
        return;
      }
      if (!TRACE_KEYS[key]) return; /* liste blanche : aucun texte clinique */
      if (typeof value === 'number' || typeof value === 'boolean') { out[key] = value; return; }
      if (typeof value === 'string') { out[key] = scrubText(value, request).slice(0, 120); }
    });
    return out;
  }

  function eventId() {
    if (IDM.store && typeof IDM.store.uid === 'function') return IDM.store.uid('EVT');
    return 'EVT-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  function actorInfo(actor) {
    if (!actor) return { id: 'system', name: 'system', role: 'system' };
    if (typeof actor === 'string') return { id: actor, name: actor, role: 'unknown' };
    return {
      id: actor.id || actor.userId || actor.actorId || 'unknown',
      name: actor.name || actor.actorName || '—',
      role: actor.role || actor.actorRole || 'unknown'
    };
  }

  /* ---------- évaluation ---------- */
  function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }

  function buildAssessPayload(request) {
    var db = localDb(), rules = db.rules || {};
    var member = (db.members || []).find(function (m) { return m.id === request.memberId; }) || null;
    var tenure = member && member.joinedAt
      ? Math.floor((Date.now() - new Date(member.joinedAt).getTime()) / 86400000) : 0;
    var recent = (db.contributions || []).filter(function (c) {
      return c.receiverMemberId === request.memberId && new Date(c.date) > new Date(Date.now() - 90 * 86400000);
    }).length;
    var excluded = (rules.exclusions || []).some(function (x) {
      return String(request.diagnosis || '').toLowerCase().indexOf(String(x).toLowerCase().slice(0, 8)) >= 0;
    });
    /* Aucun texte clinique n'est envoyé : uniquement des indicateurs et un hash. */
    return {
      requestId: request.id || null,
      requestRef: request.ref || null,
      memberId: request.memberId || null,
      providerId: request.providerId || null,
      careType: request.careType || null,
      amount: Number(request.estimate) || 0,
      currency: 'XAF',
      estimate: Number(request.estimate) || 0,
      invoiceAmount: request.invoice ? Number(request.invoice.amount) || 0 : null,
      creditNeed: !!request.creditNeed,
      documentCount: (request.documents || []).length,
      waitingDays: Number(rules.waitingDays) || 0,
      memberTenureDays: Math.max(0, tenure),
      recentContributions90d: recent,
      walletBalance: member ? Number(member.wallet) || 0 : 0,
      ceiling: Number((rules.ceilings || {})[request.careType]) || 0,
      exclusionFlag: excluded,
      diagnosisHash: hashText(request.diagnosis)
    };
  }

  function toCodes(value) {
    var list = Array.isArray(value) ? value : (value == null ? [] : String(value).split(/[,;|]/));
    return list.map(function (item) {
      if (item && typeof item === 'object') item = item.code || item.reason || item.id || '';
      return String(item || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48);
    }).filter(Boolean).slice(0, 12);
  }

  function toAlerts(value, request) {
    var list = Array.isArray(value) ? value : (value == null ? [] : [value]);
    return list.map(function (item) {
      if (item && typeof item === 'object') item = item.message || item.text || item.label || '';
      return localizedAlert(scrubText(item, request));
    }).filter(Boolean).slice(0, 8);
  }

  function normalizeAdvisory(raw, request, source) {
    var data = raw || {};
    if (data.advisory && typeof data.advisory === 'object') data = data.advisory;
    if (data.result && typeof data.result === 'object') data = data.result;
    var score = Number(data.score != null ? data.score : data.riskScore);
    if (!isFinite(score)) score = 60;
    score = clamp(Math.round(score), 0, 100);
    var recRaw = String(data.recommendation || data.decision || data.verdict || '').toLowerCase();
    var recommendation = /reject|refus|deny|rejet/.test(recRaw) ? 'reject'
      : /approve|accept|accord|approuv/.test(recRaw) ? 'approve'
        : (recRaw ? 'review' : (score >= 75 ? 'approve' : score <= 40 ? 'reject' : 'review'));
    var codes = toCodes(data.reasonCodes || data.reasons || data.codes || data.flags);
    if (!codes.length) codes.push('AI_NO_REASON_CODES');
    var alerts = toAlerts(data.alerts || data.warnings || data.messages || data.notes, request);
    if (!alerts.length) alerts.push(alertText('ai.alerts.noDetails', 'Analyse conseil reçue sans alerte détaillée.'));
    var sources = Array.isArray(data.sources) ? data.sources.slice(0, 4).map(function (s) {
      if (!s || typeof s !== 'object') return { id: String(s || ''), source: String(s || '') };
      return { id: String(s.id || ''), source: String(s.source || ''), score: s.score };
    }) : [];
    var explanation = typeof data.explanation === 'string' ? data.explanation.slice(0, 900) : '';
    return {
      advisory: true,
      requestId: request.id || null,
      requestRef: request.ref || null,
      score: score,
      recommendation: recommendation,
      reasonCodes: codes,
      alerts: alerts,
      explanation: explanation,
      sources: sources,
      explanationAvailable: data.explanationAvailable === true || !!explanation,
      disclaimer: t('ai.disclaimer', DISCLAIMER),
      source: source || 'ai',
      assessedAt: new Date().toISOString()
    };
  }

  function fallbackAssessment(request) {
    var p = buildAssessPayload(request || {});
    var codes = [], alerts = [], score = 100, hardFail = false;
    function flag(code, message, penalty, hard) {
      codes.push(code); alerts.push(message); score -= penalty;
      if (hard) hardFail = true;
    }
    if (p.exclusionFlag) flag('EXCLUDED_CARE', alertText('ai.alerts.excludedCare', 'Soin potentiellement exclu au regard des règles.'), 35, true);
    if (p.memberTenureDays < p.waitingDays) flag('WAITING_PERIOD_NOT_MET', alertText('ai.alerts.waitingPeriod', 'Délai de carence non atteint.'), 30, true);
    if (p.ceiling && p.estimate > p.ceiling) flag('ABOVE_CEILING', alertText('ai.alerts.aboveCeiling', 'Montant supérieur au plafond de couverture.'), 25, false);
    if (p.recentContributions90d < 1) flag('NO_RECENT_CONTRIBUTION', alertText('ai.alerts.noRecentContribution', 'Aucune cotisation récente enregistrée.'), 12, false);
    if (!p.creditNeed && p.walletBalance < p.estimate) flag('INSUFFICIENT_BALANCE', alertText('ai.alerts.insufficientBalance', 'Solde insuffisant au regard de l’estimation.'), 12, false);
    if (p.documentCount < 1) flag('MISSING_DOCUMENTS', alertText('ai.alerts.missingDocuments', 'Pièces justificatives manquantes.'), 10, false);
    if (p.creditNeed) { codes.push('CREDIT_NEED'); alerts.push(alertText('ai.alerts.creditNeed', 'Crédit-santé demandé : contrôle renforcé.')); score -= 5; }
    if (p.invoiceAmount && p.estimate && p.invoiceAmount > p.estimate * 1.2) flag('INVOICE_VARIANCE', alertText('ai.alerts.invoiceVariance', 'Facture nettement supérieure à l’estimation.'), 10, false);
    score = clamp(score, 0, 100);
    var recommendation = (hardFail || score < 45) ? 'reject' : (score < 75 ? 'review' : 'approve');
    if (!codes.length) codes.push('RULES_OK');
    if (!alerts.length) alerts.push(alertText('ai.alerts.rulesOk', 'Contrôles locaux conformes.'));
    return {
      advisory: true,
      requestId: request && request.id || null,
      requestRef: request && request.ref || null,
      score: score,
      recommendation: recommendation,
      reasonCodes: codes,
      alerts: alerts,
      disclaimer: t('ai.disclaimer', DISCLAIMER),
      source: 'fallback',
      assessedAt: new Date().toISOString()
    };
  }

  /* Le module ne rejette jamais : une panne IA produit un avis de repli. */
  function assess(request) {
    if (!request || typeof request !== 'object') return Promise.resolve(fallbackAssessment({}));
    return fetchJson(AI_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildAssessPayload(request))
    }, TIMEOUT_MS).then(function (data) {
      var raw = data && (data.advisory || data.result || data.data || data);
      return normalizeAdvisory(raw, request, (data && data.source) || 'ai');
    }).catch(function () {
      var advisory = fallbackAssessment(request);
      advisory.reasonCodes.unshift('AI_ENDPOINT_UNAVAILABLE');
      advisory.alerts.unshift(alertText('ai.alerts.endpointUnavailable', 'Analyse IA indisponible : évaluation de repli appliquée.'));
      return advisory;
    });
  }

  /* Explication LLM à la demande. Volontairement séparée de assess() : la
   * génération locale sur CPU peut prendre plusieurs dizaines de secondes, on
   * ne la déclenche donc que sur action explicite de l'utilisateur. */
  function explainAssessment(request) {
    if (!request || typeof request !== 'object') {
      return Promise.resolve({ explanation: '', sources: [], available: false });
    }
    var payload = buildAssessPayload(request);
    payload.withExplanation = true;
    payload.lang = (IDM.i18n && typeof IDM.i18n.getLanguage === 'function' && IDM.i18n.getLanguage()) || 'fr';
    return fetchJson(AI_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }, 180000).then(function (data) {
      var raw = data && (data.advisory || data.result || data.data || data);
      var text = String((raw && raw.explanation) || '').trim();
      return {
        explanation: text,
        sources: Array.isArray(raw && raw.sources) ? raw.sources : [],
        available: !!(raw && raw.explanationAvailable) || !!text
      };
    }).catch(function () {
      return { explanation: '', sources: [], available: false };
    });
  }

  /* ---------- journal de traçabilité ---------- */
  function log(event, actor) {
    event = event || {};
    var actorData = actorInfo(actor);
    var request = findRequest(event.requestId || event.ref);
    var record = {
      eventId: event.eventId || eventId(),
      requestId: event.requestId || (request && request.id) || null,
      eventType: String(event.eventType || event.type || 'trace').slice(0, 64),
      actorId: actorData.id,
      actorName: actorData.name,
      actorRole: actorData.role,
      at: event.at || new Date().toISOString(),
      payload: sanitizePayload(event.payload || {}, request, 0)
    };
    if (!window.fetch) return Promise.resolve({ ok: false, error: 'fetch indisponible' });
    return fetchJson(traceUrl({}), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(record)
    }, TIMEOUT_MS).then(function (data) {
      return data && typeof data === 'object' ? data : { ok: true };
    }).catch(function (err) {
      return { ok: false, error: err && err.message ? err.message : 'trace indisponible' };
    });
  }

  function getTrace(requestId) {
    return fetchJson(traceUrl({ requestId: requestId || '' }), { cache: 'no-store' }, TIMEOUT_MS)
      .then(function (data) {
        var list = data && (data.trace || data.events || data.entries || data.records || data.items);
        if (!Array.isArray(list) && Array.isArray(data)) list = data;
        return Array.isArray(list) ? list : [];
      }).catch(function () { return []; });
  }

  function verifyTrace() {
    return fetchJson(traceUrl({ verify: '1' }), { cache: 'no-store' }, TIMEOUT_MS)
      .then(function (data) {
        var result = data && (data.verification || data.verify || data.result || data);
        if (!result || typeof result !== 'object') result = {};
        var ok = result.ok === true || result.verified === true || result.valid === true;
        if (result.ok === false || result.verified === false || result.valid === false) ok = false;
        var count = result.count != null ? Number(result.count)
          : (result.checked != null ? Number(result.checked)
            : (Array.isArray(result.events) ? result.events.length : null));
        return {
          ok: ok,
          verified: ok,
          count: isFinite(count) ? count : null,
          details: result.error || result.details || result.message || result.reason || '',
          checkedAt: new Date().toISOString()
        };
      }).catch(function (err) {
        return { ok: false, verified: false, count: null, details: (err && err.message) || 'indisponible', checkedAt: new Date().toISOString() };
      });
  }

  IDM.decisionSupport = {
    assess: assess,
    explainAssessment: explainAssessment,
    log: log,
    getTrace: getTrace,
    verifyTrace: verifyTrace,
    fallbackAssessment: fallbackAssessment,
    sanitizePayload: sanitizePayload,
    endpoint: AI_ENDPOINT,
    disclaimer: DISCLAIMER,
    timeoutMs: TIMEOUT_MS
  };
})();
