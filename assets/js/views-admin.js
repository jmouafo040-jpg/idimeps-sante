/* IDIMEPS-Santé — Espace administration */
(function () {
  'use strict';
  var IDM = window.IDM;
  IDM.views = IDM.views || {};
  var V = IDM.view, esc = IDM.esc, fmt = IDM.fmt, ui = IDM.ui, log = IDM.log, store = IDM.store;
  var $ = IDM.$, $$ = IDM.$$, tr = IDM.tr;
  var CAISSE_ID = 'u5';
  function t(key, fallback, vars) { return typeof tr === 'function' ? tr(key, fallback, vars) : fallback; }

  /* Les anciens événements de trace peuvent contenir du texte doublement encodé
   * (UTF-8 lu comme CP850 puis réencodé). On le répare uniquement à l'affichage :
   * la trace stockée et son empreinte SHA-256 ne sont jamais modifiées. */
  var CP850_HIGH = '\u00c7\u00fc\u00e9\u00e2\u00e4\u00e0\u00e5\u00e7\u00ea\u00eb\u00e8\u00ef\u00ee\u00ec\u00c4\u00c5\u00c9\u00e6\u00c6\u00f4\u00f6\u00f2\u00fb\u00f9\u00ff\u00d6\u00dc\u00f8\u00a3\u00d8\u00d7\u0192\u00e1\u00ed\u00f3\u00fa\u00f1\u00d1\u00aa\u00ba\u00bf\u00ae\u00ac\u00bd\u00bc\u00a1\u00ab\u00bb\u2591\u2592\u2593\u2502\u2524\u00c1\u00c2\u00c0\u00a9\u2563\u2551\u2557\u255d\u00a2\u00a5\u2510\u2514\u2534\u252c\u251c\u2500\u253c\u00e3\u00c3\u255a\u2554\u2569\u2566\u2560\u2550\u256c\u00a4\u00f0\u00d0\u00ca\u00cb\u00c8\u0131\u00cd\u00ce\u00cf\u2518\u250c\u2588\u2584\u00a6\u00cc\u2580\u00d3\u00df\u00d4\u00d2\u00f5\u00d5\u00b5\u00fe\u00de\u00da\u00db\u00d9\u00fd\u00dd\u00af\u00b4\u00ad\u00b1\u2017\u00be\u00b6\u00a7\u00f7\u00b8\u00b0\u00a8\u00b7\u00b9\u00b3\u00b2\u25a0\u00a0';
  function displayText(value) {
    var text = String(value == null ? '' : value);
    if (!/[^\x00-\x7f]/.test(text) || typeof TextDecoder === 'undefined') return text;
    var byteOf = {};
    for (var i = 0; i < CP850_HIGH.length; i++) byteOf[CP850_HIGH.charAt(i)] = 0x80 + i;
    var bytes = [], changed = false;
    for (var j = 0; j < text.length; j++) {
      var ch = text.charAt(j), b = byteOf[ch];
      if (b != null) { bytes.push(b); changed = true; }
      else if (ch.charCodeAt(0) < 0x80) bytes.push(ch.charCodeAt(0));
      else return text; /* autre encodage : on ne touche pas */
    }
    if (!changed) return text;
    try {
      var decoded = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes));
      return decoded && decoded.indexOf('\ufffd') < 0 ? decoded : text;
    } catch (e) { return text; }
  }

  /* L'aide à la décision est optionnelle et purement consultative. */
  function support() { return (IDM.decisionSupport && typeof IDM.decisionSupport.assess === 'function') ? IDM.decisionSupport : null; }
  function trace(requestId, eventType, payload, actor) {
    var ds = support();
    if (!ds || typeof ds.log !== 'function') return;
    try {
      var result = ds.log({ requestId: requestId, eventType: eventType, payload: payload }, actor);
      if (result && typeof result.catch === 'function') result.catch(function () {});
    } catch (e) { /* la trace ne bloque jamais le flux métier */ }
  }
  /* La projection MySQL care_requests.aiAssessment ne conserve que des
   * métadonnées : jamais de texte clinique, jamais de décision exécutoire. */
  function recordAssessment(r, advisory) {
    if (!r || !advisory) return;
    try {
      store.update(function (db) {
        var req = db.requests.find(function (x) { return x.id === r.id; });
        if (!req) return;
        req.aiAssessment = {
          score: advisory.score,
          recommendation: advisory.recommendation,
          reasonCodes: advisory.reasonCodes || [],
          source: advisory.source || 'ai',
          assessedAt: advisory.assessedAt || new Date().toISOString(),
          advisoryOnly: true
        };
      });
    } catch (e) { /* l’avis reste consultatif même si la copie locale échoue */ }
  }
  function advisoryBadge(advisory) {
    var rec = advisory && advisory.recommendation;
    var cls = rec === 'reject' ? 'danger' : rec === 'review' ? 'warn' : 'ok';
    var label = rec === 'reject' ? t('ai.badgeReject', 'Rejet conseillé')
      : rec === 'review' ? t('ai.badgeReview', 'Contrôle humain renforcé')
      : t('ai.badgeApprove', 'Favorable (conseil)');
    return '<span class="badge badge-' + cls + '"><span class="badge-dot"></span>' + esc(label) + '</span>';
  }
  function advisoryPanel(advisory) {
    var codes = (advisory.reasonCodes || []).map(function (c) { return '<code>' + esc(c) + '</code>'; }).join(' ');
    var alerts = (advisory.alerts || []).map(function (a) { return '<li>' + esc(a) + '</li>'; }).join('');
    var explanation = String(advisory.explanation || '').trim().slice(0, 800);
    var sources = Array.isArray(advisory.sources) ? advisory.sources.slice(0, 4) : [];
    return '<span class="notice-icon">' + (advisory.recommendation === 'reject' ? '⚠' : 'i') + '</span><div>' +
      '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><strong>' + esc(t('ai.score', 'Score conseil : {score}/100', { score: advisory.score })) + '</strong>' + advisoryBadge(advisory) +
      '<small class="muted">' + esc(t('ai.source', 'source')) + ' ' + esc(advisory.source || 'ai') + '</small>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-action="ai-refresh">' + esc(t('ai.refresh', '↻ Relancer l’analyse')) + '</button>' +
      (!explanation ? '<button type="button" class="btn btn-ghost btn-sm" data-action="ai-explain">' + esc(t('ai.explainButton', 'Explication IA locale')) + '</button>' : '') + '</div>' +
      (codes ? '<div class="mt-1"><small class="muted">' + esc(t('ai.reasonCodes', 'Codes motifs :')) + '</small> ' + codes + '</div>' : '') +
      (alerts ? '<ul class="tiny mt-1" style="margin:6px 0 0 18px;padding:0">' + alerts + '</ul>' : '') +
      (explanation ? '<div class="tiny mt-1"><strong>' + esc(t('ai.explanationTitle', 'Explication (IA locale)')) + '</strong> ' + esc(explanation) + '</div>' : '') +
      (sources.length ? '<div class="tiny muted mt-1"><strong>' + esc(t('ai.explanationSources', 'Sources de l’explication :')) + '</strong> ' +
        sources.map(function (s) { return '<code>' + esc(String((s && (s.source || s.id)) || '—').slice(0, 110)) + '</code>'; }).join(' ') + '</div>' : '') +
      '<div class="tiny muted mt-1"><strong>' + esc(t('ai.disclaimerShort', 'décision conseil — validation humaine requise')) + '</strong></div>' +
      '</div>';
  }

  function checksFor(ctx, r) {
    var db = ctx.db, m = db.members.find(function (x) { return x.id === r.memberId; });
    var memberAge = m ? Math.floor((Date.now() - new Date(m.joinedAt).getTime()) / 86400000) : 0;
    var recent = db.contributions.filter(function (c) { return c.receiverMemberId === r.memberId && new Date(c.date) > new Date(Date.now() - 90 * 86400000); }).length;
    var ceiling = db.rules.ceilings[r.careType] || 0;
    var excluded = (db.rules.exclusions || []).some(function (x) { return r.diagnosis.toLowerCase().indexOf(x.toLowerCase().slice(0, 8)) >= 0; });
    var balance = m ? m.wallet : 0;
    return [
      { label: 'Ancienneté du membre', ok: memberAge >= db.rules.waitingDays, detail: memberAge + ' jours (' + db.rules.waitingDays + ' requis)' },
      { label: 'Régularité des cotisations', ok: recent >= 1, detail: recent + ' versement(s) sur 90 jours' },
      { label: 'Solde disponible', ok: balance >= r.estimate || r.creditNeed, detail: fmt.money(balance) + (r.creditNeed ? ' · crédit demandé' : '') },
      { label: 'Plafond de couverture', ok: r.estimate <= ceiling, detail: fmt.money(r.estimate) + ' / ' + fmt.money(ceiling) },
      { label: 'Exclusions', ok: !excluded, detail: excluded ? 'Soin potentiellement exclu' : 'Aucune exclusion détectée' }
    ];
  }

  function reviewModal(ctx, r) {
    var checks = checksFor(ctx, r);
    var m = ctx.db.members.find(function (x) { return x.id === r.memberId; });
    var prov = ctx.db.providers.find(function (x) { return x.id === r.providerId; });
    ui.modal({
      title: 'Analyse de la demande · ' + r.ref, subtitle: r.patientName + ' · ' + r.diagnosis, size: 'wide',
      content: '<div class="form-grid">' +
        '<div class="field"><label>Patient</label><div class="input" style="background:#f8fbfc">' + esc(r.patientName) + '</div></div>' +
        '<div class="field"><label>Membre</label><div class="input" style="background:#f8fbfc">' + esc(m ? m.name + ' · ' + m.matricule : '—') + '</div></div>' +
        '<div class="field"><label>Établissement</label><div class="input" style="background:#f8fbfc">' + esc(prov ? prov.name : '—') + '</div></div>' +
        '<div class="field"><label>Montant estimé</label><div class="input" style="background:#f8fbfc">' + fmt.money(r.estimate) + '</div></div>' +
        '<div class="field col-span-2"><label>Documents fournis</label><div class="input" style="background:#f8fbfc">' + esc((r.documents || []).join(', ') || 'Aucun document') + '</div></div>' +
        '</div><label class="form-label">Contrôles automatiques</label><div class="checks">' + checks.map(function (c) {
          return '<div class="check ' + (c.ok ? 'pass' : 'fail') + '"><b>' + (c.ok ? '✓' : '!') + '</b><span><strong>' + esc(c.label) + '</strong><br><small class="muted">' + esc(c.detail) + '</small></span></div>';
        }).join('') + '</div>' +
        '<label class="form-label mt-3">' + esc(t('ai.panelTitle', 'Analyse IA (conseil)')) + '</label>' +
        '<div id="aiPanel" class="notice notice-info"><span class="notice-icon">i</span><div>' + esc(t('ai.pending', 'Analyse IA (conseil) en cours…')) + '</div></div>' +
        '<div class="tiny muted mt-2">' + esc(t('ai.humanValidationNote', 'Validation humaine requise : l’approbation n’est produite que par votre clic explicite sur « Approuver la prise en charge ».')) + '</div>' +
        '<div class="field mt-3"><label>Motif de la décision</label><textarea class="textarea" id="decisionNote" placeholder="Précisez le motifs de l’approbation ou du rejet…"></textarea></div>' +
        '<div class="notice notice-warn"><span class="notice-icon">⚠</span><div>' + esc(t('ai.roleSeparationNote', 'Séparation des rôles : le médecin référent valide le bien-fondé médical. Le paiement sera exécuté uniquement par le service caisse, après réception de la facture finale.')) + '</div></div>',
      confirmText: 'Approuver la prise en charge', cancelText: 'Annuler',
      onConfirm: function (root, close) {
        var note = $('#decisionNote', root).value.trim() || 'Dossier analysé selon les règles de couverture.';
        var authRef = null;
        store.update(function (db) {
          var req = db.requests.find(function (x) { return x.id === r.id; });
          req.status = 'approved'; req.reviewedAt = new Date().toISOString();
          req.reviewerId = ctx.user.id; req.reviewerName = ctx.user.name; req.decisionNote = note;
          req.authorizationRef = 'AUT-' + new Date().getFullYear() + '-' + String(100 + db.requests.length);
          authRef = req.authorizationRef;
          log.audit(db, ctx.user.name, 'Prise en charge approuvée', r.ref + ' — ' + fmt.money(r.estimate));
          var mu = db.users.find(function (u) { return u.memberId === r.memberId; });
          if (mu) log.notify(db, mu.id, 'Prise en charge approuvée', r.ref + ' (' + r.patientName + ') a été validée. Autorisation ' + req.authorizationRef, 'success');
        });
        trace(r.id, 'human_approval', { requestId: r.id, requestRef: r.ref, amount: r.invoice ? r.invoice.amount : r.estimate, authorizationRef: authRef, status: 'approved', reviewerId: ctx.user.id }, ctx.user);
        close(); ui.toast('Prise en charge approuvée. Autorisation émise.', 'success'); IDM.app.render();
      },
      onOpen: function (root, close) {
        var panel = $('#aiPanel', root);
        function show(advisory) {
          if (!panel) return;
          panel.className = 'notice ' + (advisory.recommendation === 'reject' ? 'notice-warn' : 'notice-info');
          panel.innerHTML = advisoryPanel(advisory);
          recordAssessment(r, advisory);
          var refresh = $('[data-action="ai-refresh"]', panel);
          if (refresh) refresh.addEventListener('click', runAnalysis);
          var explainBtn = $('[data-action="ai-explain"]', panel);
          if (explainBtn) explainBtn.addEventListener('click', function () {
            var ds = support();
            if (!ds || typeof ds.explainAssessment !== 'function') return;
            explainBtn.disabled = true;
            explainBtn.textContent = t('ai.explaining', 'Génération de l’explication…');
            ds.explainAssessment(r).then(function (res) {
              var merged = {
                score: advisory.score,
                recommendation: advisory.recommendation,
                reasonCodes: advisory.reasonCodes,
                alerts: advisory.alerts,
                source: advisory.source,
                explanation: res && res.available ? res.explanation : '',
                sources: res && res.available ? res.sources : [],
                explanationAvailable: !!(res && res.available)
              };
              panel.innerHTML = advisoryPanel(merged);
              if (!res || !res.available) {
                var note = document.createElement('div');
                note.className = 'tiny muted mt-1';
                note.textContent = t('ai.explanationUnavailable', 'Explication IA locale indisponible. L’avis déterministe reste valable.');
                panel.appendChild(note);
              }
              var again = $('[data-action="ai-refresh"]', panel);
              if (again) again.addEventListener('click', runAnalysis);
            });
          });
        }
        function runAnalysis() {
          if (!panel) return;
          panel.className = 'notice notice-info';
          panel.innerHTML = '<span class="notice-icon">i</span><div>' + esc(t('ai.pending', 'Analyse IA (conseil) en cours…')) + '</div>';
          var ds = support();
          if (!ds) { panel.innerHTML = '<span class="notice-icon">⚠</span><div>' + esc(t('ai.unavailable', 'Module d’analyse indisponible. Décision conseil — validation humaine requise.')) + '</div>'; return; }
          try {
            ds.assess(r).then(function (advisory) {
              show(advisory);
              trace(r.id, 'ai_decision', { requestId: r.id, requestRef: r.ref, amount: r.invoice ? r.invoice.amount : r.estimate, score: advisory.score, recommendation: advisory.recommendation, outcome: advisory.recommendation, reasonCodes: advisory.reasonCodes, source: advisory.source, stage: 'review' }, ctx.user);
            }).catch(function () {
              panel.innerHTML = '<span class="notice-icon">⚠</span><div>' + esc(t('ai.error', 'Analyse IA indisponible. Décision conseil — validation humaine requise.')) + '</div>';
            });
          } catch (e) {
            panel.innerHTML = '<span class="notice-icon">⚠</span><div>' + esc(t('ai.error', 'Analyse IA indisponible. Décision conseil — validation humaine requise.')) + '</div>';
          }
        }
        runAnalysis();
        var reject = document.createElement('button');
        reject.className = 'btn btn-danger'; reject.textContent = 'Rejeter la demande';
        reject.onclick = function () {
          var note = $('#decisionNote', root).value.trim() || 'Critères de couverture non remplis.';
          store.update(function (db) {
            var req = db.requests.find(function (x) { return x.id === r.id; });
            req.status = 'rejected'; req.reviewedAt = new Date().toISOString();
            req.reviewerId = ctx.user.id; req.reviewerName = ctx.user.name; req.decisionNote = note;
            log.audit(db, ctx.user.name, 'Prise en charge rejetée', r.ref + ' — ' + note);
            var mu = db.users.find(function (u) { return u.memberId === r.memberId; });
            if (mu) log.notify(db, mu.id, 'Demande rejetée', r.ref + ' : ' + note, 'warning');
          });
          trace(r.id, 'human_rejection', { requestId: r.id, requestRef: r.ref, amount: r.estimate, status: 'rejected', reviewerId: ctx.user.id }, ctx.user);
          close(); ui.toast('Demande rejetée et motif enregistré.', 'warning'); IDM.app.render();
        };
        root.querySelector('.modal-foot').insertBefore(reject, root.querySelector('.modal-foot').firstChild);
      }
    });
  }

  function executePayment(ctx, r) {
    if (ctx.user.id !== CAISSE_ID) { ui.toast('Seul le compte « Caisse de la Mutuelle » (caisse@abiho.cm) peut exécuter un paiement.', 'warning', 'Séparation des rôles'); return; }
    if (r.reviewerId === ctx.user.id) { ui.toast('Vous ne pouvez pas payer une demande que vous avez vous-même validée.', 'warning', 'Séparation des rôles'); return; }
    var prov = ctx.db.providers.find(function (p) { return p.id === r.providerId; });
    var ds = support();

    function askHuman(warning) {
      var message = 'Verser ' + fmt.money(r.invoice.amount) + ' à ' + (prov ? prov.name : 'l’établissement') + ' pour la demande ' + r.ref + ' ?';
      if (warning) message += t('ai.paymentWarning', ' ⚠ Analyse IA (conseil) : rejet recommandé. Cet avis n’est pas décisionnaire : la décision humaine prévaut et vous pouvez poursuivre après vérification.');
      ui.confirm('Exécuter le paiement', message, function () {
        var paymentRef = 'PAY-' + new Date().getFullYear() + '-' + String(100 + ctx.db.payments.length);
        store.update(function (db) {
          var req = db.requests.find(function (x) { return x.id === r.id; });
          req.status = 'paid';
          var ref = paymentRef; /* la génération de référence reste inchangée */
          db.payments.unshift({ id: store.uid('pay'), ref: ref, requestId: r.id, providerId: r.providerId, amount: r.invoice.amount,
            date: new Date().toISOString(), method: 'Virement bancaire', authorizerId: req.reviewerId || 'u6', executorId: ctx.user.id,
            status: 'paid', note: 'Paiement direct à l’établissement partenaire.' });
          var mu = db.users.find(function (u) { return u.memberId === r.memberId; });
          if (mu) log.notify(db, mu.id, 'Paiement effectué', fmt.money(r.invoice.amount) + ' versés à ' + (prov ? prov.name : 'l’établissement') + ' pour ' + r.patientName + '. Solde restant : ' + fmt.money((db.members.find(function (m) { return m.id === r.memberId; }) || {}).wallet || 0), 'success');
          db.contributions.filter(function (c) { return c.receiverMemberId === r.memberId && c.type === 'diaspora'; }).forEach(function (c) {
            var du = db.users.find(function (u) { return u.memberId === c.payerId; });
            if (du) log.notify(db, du.id, 'Vos fonds ont servi', fmt.money(r.invoice.amount) + ' ont financé les soins de ' + r.patientName + ' (' + r.ref + ').', 'impact');
          });
          log.audit(db, ctx.user.name, 'Paiement prestataire', ref + ' — ' + fmt.money(r.invoice.amount) + ' · ' + (prov ? prov.name : '—'));
        });
        trace(r.id, 'direct_payment', {
          requestId: r.id, requestRef: r.ref, paymentRef: paymentRef, providerId: r.providerId,
          amount: r.invoice.amount, hasInvoice: !!r.invoice, invoiceAmount: r.invoice ? r.invoice.amount : null,
          authorizerId: r.reviewerId || 'u6', executorId: ctx.user.id, status: 'paid'
        }, ctx.user);
        ui.toast('Paiement exécuté et tracé dans le journal d’audit.', 'success');
        IDM.app.render();
      }, { confirmText: 'Payer l’établissement' });
    }

    if (!ds) { askHuman(false); return; }
    try {
      ds.assess(r).then(function (advisory) {
        recordAssessment(r, advisory);
        trace(r.id, 'ai_decision', {
          requestId: r.id, requestRef: r.ref, amount: r.invoice ? r.invoice.amount : r.estimate,
          score: advisory.score, recommendation: advisory.recommendation,
          outcome: advisory.recommendation, reasonCodes: advisory.reasonCodes,
          source: advisory.source, stage: 'payment'
        }, ctx.user);
        askHuman(!!advisory && advisory.recommendation === 'reject');
      }).catch(function () { askHuman(false); });
    } catch (e) { askHuman(false); }
  }

  function invoiceModal(ctx, r) {
    ui.modal({
      title: 'Facture finale · ' + r.ref, subtitle: r.patientName + ' · ' + r.diagnosis, size: 'wide',
      content: '<div class="form-grid">' +
        '<div class="field col-span-2"><label>Montant total de la facture (FCFA) <span class="req">*</span></label><div class="input-group"><input class="input" id="iAmount" type="number" min="1000" value="' + (r.invoice ? r.invoice.amount : r.estimate) + '"><span class="addon">FCFA</span></div></div>' +
        '</div><label class="form-label">Détail des actes et médicaments</label><div id="iItems">' +
        (r.invoice ? r.invoice.items : [{ label: '', amount: '' }]).map(function (it) { return invoiceRow(it.label, it.amount); }).join('') +
        '</div><button class="btn btn-ghost btn-sm mt-1" type="button" id="iAdd">+ Ajouter une ligne</button>' +
        (r.invoice ? '<div class="notice notice-info mt-3"><span class="notice-icon">i</span><div>Facture soumise le ' + fmt.date(r.invoice.date) + ' par ' + esc(r.invoice.submittedBy) + '. Vous pouvez la modifier avant paiement.</div></div>' : ''),
      confirmText: 'Enregistrer la facture',
      onOpen: function (root) {
        $('#iAdd', root).addEventListener('click', function () { $('#iItems', root).insertAdjacentHTML('beforeend', invoiceRow('', '')); });
        IDM.on('[data-i-remove]', 'click', function () { this.parentElement.remove(); }, root);
      },
      onConfirm: function (root, close) {
        var amount = Number($('#iAmount', root).value);
        if (!amount) { ui.toast('Indiquez le montant de la facture.', 'warning'); return false; }
        var items = $$('.i-row', root).map(function (row) {
          return { label: row.querySelector('[data-i-label]').value.trim() || 'Acte médical', amount: Number(row.querySelector('[data-i-amount]').value) || 0 };
        }).filter(function (x) { return x.amount > 0; });
        var invoiceStatus = null;
        store.update(function (db) {
          var req = db.requests.find(function (x) { return x.id === r.id; });
          req.invoice = { amount: amount, date: new Date().toISOString(), items: items, submittedBy: ctx.user.name };
          if (req.status === 'approved') req.status = 'invoiced';
          invoiceStatus = req.status;
          log.audit(db, ctx.user.name, 'Facture enregistrée', r.ref + ' — ' + fmt.money(amount));
          log.notify(db, 'u5', 'Facture à payer', r.ref + ' — ' + fmt.money(amount) + ' / ' + (ctx.db.providers.find(function (p) { return p.id === r.providerId; }) || {}).name, 'warning');
        });
        trace(r.id, 'invoice_recorded', {
          requestId: r.id, requestRef: r.ref, providerId: r.providerId,
          hasInvoice: true, amount: amount, invoiceAmount: amount, status: invoiceStatus
        }, ctx.user);
        close(); ui.toast('Facture enregistrée. Le service caisse peut exécuter le paiement.', 'success'); IDM.app.render();
      }
    });
  }
  function invoiceRow(label, amount) {
    return '<div class="i-row beneficiary-row" style="grid-template-columns:1fr 140px 36px"><input class="input" data-i-label placeholder="Acte, médicament, examen…" value="' + esc(label) + '"><input class="input" data-i-amount type="number" min="0" placeholder="Montant" value="' + esc(amount) + '"><button class="icon-btn" type="button" data-i-remove>×</button></div>';
  }

  /* ---------- Transparence : journal de trace et vérification ---------- */
  function traceEventRow(event) {
    var p = event.payload || {};
    var date = fmt.dateTime(event.createdAt || event.at || event.date || event.timestamp);
    var actor = displayText(event.actorName || event.actor || '—');
    var title = displayText(event.eventType || event.type || 'trace');
    var bits = [];
    if (p.requestRef || p.ref) bits.push('demande ' + (p.requestRef || p.ref));
    if (p.paymentRef) bits.push('paiement ' + p.paymentRef);
    if (p.authorizationRef) bits.push('autorisation ' + p.authorizationRef);
    if (p.amount != null) bits.push(fmt.money(p.amount));
    if (p.invoiceAmount != null) bits.push('facture ' + fmt.money(p.invoiceAmount));
    if (p.recommendation || p.outcome) bits.push('conseil ' + (p.recommendation || p.outcome));
    if (p.reasonCodes && p.reasonCodes.length) bits.push(p.reasonCodes.join(', '));
    return V.activity('⌕', 'blue', title, date + ' · ' + actor, '', false) +
      (bits.length ? '<div class="tiny muted" style="padding:0 0 10px 44px">' + esc(displayText(bits.join(' · '))) + '</div>' : '');
  }

  function traceVerificationBlock(result) {
    var ok = !!(result && (result.ok === true || result.verified === true));
    var count = result && result.count != null ? result.count : '—';
    var details = result && result.details ? result.details : (ok ? 'Aucune anomalie signalée.' : 'Endpoint de vérification indisponible ou contrôle non concluant.');
    return '<div class="notice notice-' + (ok ? 'info' : 'warn') + '"><span class="notice-icon">' + (ok ? '✓' : '⚠') + '</span><div>' +
      '<strong>' + (ok ? 'Chaîne de traçabilité vérifiée' : 'Vérification non confirmée') + '</strong>' +
      '<div class="tiny muted mt-1">' + esc(details) + '</div>' +
      '<div class="tiny mt-1">Événements contrôlés : ' + esc(count) + '</div></div></div>';
  }

  function loadTraceData(ctx, notify) {
    var ds = support();
    var eventsHost = $('#traceEvents'), verifyHost = $('#traceVerify');
    var loading = V.empty('◌', 'Chargement…', 'Lecture du journal de traçabilité.');
    if (eventsHost) eventsHost.innerHTML = loading;
    if (verifyHost) verifyHost.innerHTML = loading;
    if (!ds || typeof ds.getTrace !== 'function') {
      if (eventsHost) eventsHost.innerHTML = V.empty('⚠', 'Journal indisponible', 'Le module de traçabilité n’est pas chargé.');
      if (verifyHost) verifyHost.innerHTML = traceVerificationBlock(null);
      return;
    }
    var verify = ds.verifyTrace ? ds.verifyTrace() : Promise.resolve({ ok: false, details: 'Vérification non disponible.' });
    Promise.all([ds.getTrace(), verify]).then(function (results) {
      var events = Array.isArray(results[0]) ? results[0] : [];
      if (eventsHost) eventsHost.innerHTML = events.slice(0, 40).map(traceEventRow).join('') ||
        V.empty('✓', 'Aucun événement', 'Aucune trace enregistrée pour le moment.');
      if (verifyHost) verifyHost.innerHTML = traceVerificationBlock(results[1]);
      if (notify && ui.toast) ui.toast('Journal de traçabilité actualisé.', 'success');
    }).catch(function () {
      if (eventsHost) eventsHost.innerHTML = V.empty('⚠', 'Lecture impossible', 'Le journal de traçabilité est momentanément indisponible.');
      if (verifyHost) verifyHost.innerHTML = traceVerificationBlock(null);
    });
  }

  function renderTransparency(ctx) {
    setTimeout(function () { loadTraceData(ctx, false); }, 0);
    return V.pageHead('Transparence des décisions', 'Avis IA (conseil), validations humaines, factures et paiements directs : journal immuable.',
        '<button class="btn btn-ghost" data-action="refresh-trace">' + V.icon('file') + ' Actualiser le journal</button>') +
      '<div class="panel-grid equal">' +
        V.panel('Événements récents', 'Journal append-only : identifiants, références, montants et codes uniquement',
          '<div id="traceEvents">' + V.empty('◌', 'Chargement…', 'Lecture du journal de traçabilité.') + '</div>') +
        V.panel('Vérification d’intégrité', 'Contrôle de la chaîne de traçabilité',
          '<div id="traceVerify">' + V.empty('◌', 'Chargement…', 'Vérification de la chaîne.') + '</div>') +
      '</div>' +
      '<div class="notice notice-info mt-3"><span class="notice-icon">i</span><div>décision conseil — validation humaine requise. L’analyse IA ne valide aucune demande et n’exécute aucun paiement : elle produit uniquement un score, des codes motif et des alertes. Le texte clinique n’est jamais inscrit dans le journal.</div></div>';
  }

  var transparencyView = {
    title: 'Transparence des décisions', icon: 'shield', label: 'Transparence IA',
    render: renderTransparency,
    after: function (ctx) {
      IDM.on('[data-action="refresh-trace"]', 'click', function () { loadTraceData(ctx, true); });
    }
  };

  var views = {
    dashboard: {
      title: 'Tableau de bord', icon: 'home', label: 'Vue d’ensemble',
      render: function (ctx) {
        var db = ctx.db;
        var pending = db.requests.filter(function (r) { return r.status === 'pending'; });
        var incomings = db.contributions.reduce(function (a, c) { return a + c.received; }, 0);
        var outgoings = db.payments.reduce(function (a, p) { return a + p.amount; }, 0);
        var availability = incomings - outgoings;
        var month = db.contributions.filter(function (c) { var d = new Date(c.date), n = new Date(); return d.getMonth() === n.getMonth() && d.getFullYear() === n.getFullYear(); }).reduce(function (a, c) { return a + c.received; }, 0);
        var cashflow = IDM.monthly(db.contributions, 'date', 'received', 6);
        var cashflowOut = IDM.monthly(db.payments, 'date', 'amount', 6);
        var series = cashflow.map(function (d, i) { return { label: d.label, value: d.value - cashflowOut[i].value }; });
        return V.pageHead('Vue consolidée', 'Pilotage des fonds, des demandes de soins et des paiements.',
            '<button class="btn btn-ghost" data-action="go-reports">' + V.icon('pdf') + ' Rapports</button><button class="btn btn-primary" data-action="go-requests">Traiter les demandes (' + pending.length + ')</button>') +
          '<div class="kpi-grid">' + V.stat('Fonds disponibles', fmt.money(availability), 'collectés − décaissés', 'wallet') +
            V.stat('Cotisations du mois', fmt.money(month), 'tous canaux confondus', 'chart', { up: true, text: '+8%' }) +
            V.stat('Demandes en attente', pending.length, 'validation requise', 'bell') +
            V.stat('Paiements prestataires', db.payments.length, fmt.money(outgoings) + ' décaissés', 'check') + '</div>' +
          '<div class="panel-grid"><div>' + V.panel('Flux net de trésorerie', 'Cotisations moins paiements sur 6 mois', IDM.chart.bars(series)) + '</div>' +
            V.panel('Demandes à traiter', 'Priorité du jour', pending.slice(0, 5).map(function (r) {
              return V.activity('✚', r.creditNeed ? 'purple' : 'blue', r.patientName + ' · ' + r.careType, r.ref + ' · ' + fmt.ago(r.createdAt), fmt.money(r.estimate), false);
            }).join('') || V.empty('✓', 'Tout est à jour', 'Aucune demande en attente de validation.'), '<button class="link-btn" data-action="go-requests">Voir tout →</button>') + '</div>' +
          '<div class="panel-grid equal">' +
            V.panel('Répartition des fonds', 'Origine des cotisations', IDM.chart.donut([
              { label: 'Cotisations', value: db.contributions.filter(function (c) { return c.type === 'cotisation'; }).reduce(function (a, c) { return a + c.received; }, 0), color: '#0d9488' },
              { label: 'Diaspora', value: db.contributions.filter(function (c) { return c.type === 'diaspora'; }).reduce(function (a, c) { return a + c.received; }, 0), color: '#2563eb' },
              { label: 'Dons', value: db.contributions.filter(function (c) { return c.type === 'don'; }).reduce(function (a, c) { return a + c.received; }, 0), color: '#f59e0b' }
            ], 'Collecté', fmt.compact(incomings))) +
            V.panel('Dernières décisions', 'Extrait du journal d’audit', db.audit.slice(0, 6).map(function (a) {
              return V.activity('⌕', 'blue', a.action, a.actor + ' · ' + fmt.ago(a.date), '', false);
            }).join(''), '<button class="link-btn" data-action="go-audit">Journal complet →</button>') + '</div>';
      },
      after: function (ctx) {
        IDM.on('[data-action="go-requests"]', 'click', function () { IDM.app.go('requests'); });
        IDM.on('[data-action="go-reports"]', 'click', function () { IDM.app.go('reports'); });
        IDM.on('[data-action="go-audit"]', 'click', function () { IDM.app.go('audit'); });
      }
    },

    requests: {
      title: 'Demandes de prise en charge', icon: 'check', label: 'Demandes',
      render: function (ctx) {
        var db = ctx.db;
        var filter = IDM.app.state.requestFilter || 'all';
        var list = db.requests.filter(function (r) { return filter === 'all' || r.status === filter; }).sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); });
        var tabs = [['all', 'Toutes'], ['pending', 'En attente'], ['approved', 'Approuvées'], ['invoiced', 'Facturées'], ['paid', 'Payées'], ['rejected', 'Rejetées']];
        var counts = {}; tabs.forEach(function (t) { counts[t[0]] = t[0] === 'all' ? db.requests.length : db.requests.filter(function (r) { return r.status === t[0]; }).length; });
        var rows = list.map(function (r) {
          var m = db.members.find(function (x) { return x.id === r.memberId; });
          var prov = db.providers.find(function (x) { return x.id === r.providerId; });
          return '<tr><td><strong>' + esc(r.ref) + '</strong><div class="tiny muted">' + fmt.date(r.createdAt) + '</div></td>' +
            '<td><div class="table-user"><div><strong>' + esc(r.patientName) + '</strong><small>' + esc(m ? m.matricule : '—') + '</small></div></div></td>' +
            '<td>' + esc(prov ? prov.name : '—') + '</td><td>' + esc(r.careType) + '</td><td>' + fmt.money(r.invoice ? r.invoice.amount : r.estimate) + '</td>' +
            '<td>' + fmt.badge(r.status) + '</td><td><div class="row-actions">' +
            (r.status === 'pending' ? '<button class="btn btn-primary btn-sm" data-review="' + r.id + '">Analyser</button>' : '') +
            (r.status === 'approved' ? '<button class="btn btn-ghost btn-sm" data-invoice="' + r.id + '">Saisir facture</button>' : '') +
            (r.status === 'invoiced' ? '<button class="btn btn-blue btn-sm" data-pay="' + r.id + '">Payer</button>' : '') +
            (r.status !== 'pending' ? '<button class="icon-btn" data-detail="' + r.id + '" title="Détail">▧</button>' : '') +
            '</div></td></tr>';
        });
        return V.pageHead('Demandes de prise en charge', 'Analyse, validation médicale et préparation du paiement.',
            '<button class="btn btn-ghost" data-action="export">' + V.icon('pdf') + ' Export CSV</button>') +
          '<div class="tabs">' + tabs.map(function (t) { return '<button class="tab ' + (filter === t[0] ? 'active' : '') + '" data-filter="' + t[0] + '">' + t[1] + ' <span class="badge badge-muted">' + counts[t[0]] + '</span></button>'; }).join('') + '</div>' +
          V.panel('File de traitement', 'Les contrôles automatiques sont affichés lors de l’analyse', V.table(['Référence', 'Patient', 'Établissement', 'Soins', 'Montant', 'Statut', 'Actions'], rows, 'Aucune demande dans cette catégorie.'));
      },
      after: function (ctx) {
        IDM.on('[data-filter]', 'click', function () { IDM.app.state.requestFilter = this.dataset.filter; IDM.app.render(); });
        IDM.on('[data-review]', 'click', function () {
          var r = ctx.db.requests.find(function (x) { return x.id === this.dataset.review; }.bind(this)); if (r) reviewModal(ctx, r);
        });
        IDM.on('[data-invoice]', 'click', function () {
          var r = ctx.db.requests.find(function (x) { return x.id === this.dataset.invoice; }.bind(this)); if (r) invoiceModal(ctx, r);
        });
        IDM.on('[data-pay]', 'click', function () {
          var r = ctx.db.requests.find(function (x) { return x.id === this.dataset.pay; }.bind(this)); if (r) executePayment(ctx, r);
        });
        IDM.on('[data-detail]', 'click', function () {
          var r = ctx.db.requests.find(function (x) { return x.id === this.dataset.detail; }.bind(this)); if (!r) return;
          ui.modal({ title: 'Détail · ' + r.ref, size: 'wide', hideConfirm: true, cancelText: 'Fermer',
            content: '<div class="form-grid"><div class="field"><label>Patient</label><div class="input" style="background:#f8fbfc">' + esc(r.patientName) + '</div></div><div class="field"><label>Statut</label><div>' + fmt.badge(r.status) + '</div></div>' +
              '<div class="field"><label>Type de soins</label><div class="input" style="background:#f8fbfc">' + esc(r.careType) + '</div></div><div class="field"><label>Diagnostic</label><div class="input" style="background:#f8fbfc">' + esc(r.diagnosis) + '</div></div>' +
              '<div class="field col-span-2"><label>Décision</label><div class="input" style="background:#f8fbfc">' + esc(r.decisionNote || '—') + '</div></div>' +
              '<div class="field"><label>Estimation</label><div class="input" style="background:#f8fbfc">' + fmt.money(r.estimate) + '</div></div><div class="field"><label>Facture</label><div class="input" style="background:#f8fbfc">' + (r.invoice ? fmt.money(r.invoice.amount) : '—') + '</div></div></div>' });
        });
        IDM.on('[data-action="export"]', 'click', function () {
          IDM.csv('demandes-idimeps.csv', ['Référence', 'Patient', 'Soins', 'Montant', 'Statut', 'Date'],
            ctx.db.requests.map(function (r) { return [r.ref, r.patientName, r.careType, r.invoice ? r.invoice.amount : r.estimate, fmt.statusLabel(r.status), fmt.date(r.createdAt)]; }));
        });
      }
    },

    payments: {
      title: 'Paiements prestataires', icon: 'cash', label: 'Paiements',
      render: function (ctx) {
        var db = ctx.db;
        var rows = db.payments.map(function (p) {
          var r = db.requests.find(function (x) { return x.id === p.requestId; });
          var prov = db.providers.find(function (x) { return x.id === p.providerId; });
          var auth = IDM.query('admin').userById(p.authorizerId), exec = IDM.query('admin').userById(p.executorId);
          return '<tr><td><strong>' + esc(p.ref) + '</strong><div class="tiny muted">' + fmt.dateTime(p.date) + '</div></td>' +
            '<td>' + esc(prov ? prov.name : '—') + '</td><td>' + esc(r ? r.patientName : '—') + '</td><td class="strong">' + fmt.money(p.amount) + '</td>' +
            '<td class="tiny">' + esc(auth ? auth.name : '—') + '<br><span class="muted">exécuté par ' + esc(exec ? exec.name : '—') + '</span></td>' +
            '<td>' + fmt.badge(p.status) + '</td></tr>';
        });
        var toPay = db.requests.filter(function (r) { return r.status === 'invoiced'; });
        return V.pageHead('Paiements aux prestataires', 'Paiement direct, jamais en espèces au patient.',
            '<div class="badge badge-warn">' + toPay.length + ' facture(s) à régler</div>') +
          '<div class="kpi-grid kpi-3">' + V.stat('Total décaissé', fmt.money(db.payments.reduce(function (a, p) { return a + p.amount; }, 0)), db.payments.length + ' paiements', 'cash') +
            V.stat('En attente', toPay.length, 'factures reçues', 'bell') +
            V.stat('Séparation des rôles', '✓', 'validation ≠ exécution', 'shield') + '</div>' +
          (toPay.length ? V.panel('Factures en attente de règlement', 'Action réservée au service caisse', toPay.map(function (r) {
            var prov = db.providers.find(function (x) { return x.id === r.providerId; });
            return V.activity('✚', 'amber', r.ref + ' · ' + r.patientName, (prov ? prov.name : '') + ' · ' + fmt.date(r.invoice.date), fmt.money(r.invoice.amount), false);
          }).join('')) : '') +
          V.panel('Historique des décaissements', 'Chaque paiement indique l’autorisation et l’exécutant', V.table(['Référence', 'Prestataire', 'Patient', 'Montant', 'Autorisation / Exécution', 'Statut'], rows, 'Aucun paiement enregistré.')) +
          '<div class="mt-3 notice notice-warn"><span class="notice-icon">⚠</span><div><strong>Règle de gouvernance :</strong> la personne qui valide la prise en charge ne peut pas exécuter le paiement. Connectez-vous avec le compte caisse (<code>caisse@abiho.cm</code> / <code>caisse1234</code>) depuis les comptes de démonstration pour régler une facture.</div></div>';
      },
      after: function () {}
    },

    members: {
      title: 'Membres et bénéficiaires', icon: 'users', label: 'Membres',
      render: function (ctx) {
        var db = ctx.db;
        var q = (IDM.app.state.memberQuery || '').toLowerCase();
        var status = IDM.app.state.memberStatus || 'all';
        var list = db.members.filter(function (m) {
          return (status === 'all' || m.status === status) && (!q || (m.name + ' ' + m.matricule + ' ' + m.locality).toLowerCase().indexOf(q) >= 0);
        });
        var rows = list.map(function (m) {
          return '<tr><td><div class="table-user"><div class="avatar avatar-sm" style="background:' + (m.color || '#0f766e') + '">' + fmt.initials(m.name) + '</div><div><strong>' + esc(m.name) + '</strong><small>' + esc(m.matricule) + '</small></div></div></td>' +
            '<td>' + esc(m.locality) + '<div class="tiny muted">' + esc(m.country) + '</div></td><td><span class="badge badge-muted">' + esc(m.role) + '</span></td>' +
            '<td>' + esc(m.plan) + '</td><td class="strong">' + fmt.money(m.wallet) + '</td><td>' + fmt.badge(m.status) + '</td>' +
            '<td><div class="row-actions"><button class="btn btn-ghost btn-sm" data-member="' + m.id + '">Détail</button>' +
            (m.status === 'pending' ? '<button class="btn btn-primary btn-sm" data-validate="' + m.id + '">Valider</button>' : '') + '</div></td></tr>';
        });
        return V.pageHead('Membres de la mutuelle', 'Immatriculation, validation des dossiers et suivi des comptes.',
            '<button class="btn btn-ghost" data-action="export">' + V.icon('pdf') + ' Export CSV</button>') +
          '<div class="kpi-grid kpi-3">' + V.stat('Membres inscrits', db.members.length, 'tous statuts', 'users') +
            V.stat('Dossiers à valider', db.members.filter(function (m) { return m.status === 'pending'; }).length, 'action requise', 'bell') +
            V.stat('Contributeurs diaspora', db.members.filter(function (m) { return m.role === 'diaspora'; }).length, 'depuis l’étranger', 'send') + '</div>' +
          V.panel('Registre des membres', 'Recherche par nom, matricule ou localité',
            '<div class="toolbar"><div class="search-box"><input class="input" id="memberSearch" placeholder="Rechercher un membre…" value="' + esc(IDM.app.state.memberQuery || '') + '"></div>' +
            '<select class="select" id="memberStatus"><option value="all">Tous les statuts</option><option value="active" ' + (status === 'active' ? 'selected' : '') + '>Actifs</option><option value="pending" ' + (status === 'pending' ? 'selected' : '') + '>En attente</option></select></div>' +
            V.table(['Membre', 'Localité', 'Rôle', 'Formule', 'Solde', 'Statut', 'Actions'], rows, 'Aucun membre trouvé.'));
      },
      after: function (ctx) {
        $('#memberSearch').addEventListener('input', function () { IDM.app.state.memberQuery = this.value; var p = this.selectionStart; IDM.app.render(); var el = $('#memberSearch'); if (el) { el.focus(); el.setSelectionRange(p, p); } });
        $('#memberStatus').addEventListener('change', function () { IDM.app.state.memberStatus = this.value; IDM.app.render(); });
        IDM.on('[data-validate]', 'click', function () {
          var m = ctx.db.members.find(function (x) { return x.id === this.dataset.validate; }.bind(this));
          if (!m) return;
          ui.confirm('Valider le dossier', 'Activer le compte de ' + m.name + ' (' + m.matricule + ') ?', function () {
            store.update(function (db) {
              var mm = db.members.find(function (x) { return x.id === m.id; }); mm.status = 'active';
              log.audit(db, ctx.user.name, 'Validation de membre', m.matricule + ' — ' + m.name);
              var u = db.users.find(function (x) { return x.memberId === m.id; });
              if (u) log.notify(db, u.id, 'Compte activé', 'Votre dossier a été validé. Vous pouvez désormais cotiser et demander une prise en charge.', 'success');
            });
            ui.toast('Dossier validé.', 'success'); IDM.app.render();
          }, { confirmText: 'Valider le dossier' });
        });
        IDM.on('[data-member]', 'click', function () {
          var m = ctx.db.members.find(function (x) { return x.id === this.dataset.member; }.bind(this)); if (!m) return;
          ui.modal({ title: m.name + ' · ' + m.matricule, size: 'wide', hideConfirm: true, cancelText: 'Fermer',
            content: '<div class="form-grid"><div class="field"><label>Téléphone</label><div class="input" style="background:#f8fbfc">' + esc(m.phone) + '</div></div><div class="field"><label>E-mail</label><div class="input" style="background:#f8fbfc">' + esc(m.email) + '</div></div>' +
              '<div class="field"><label>Localité</label><div class="input" style="background:#f8fbfc">' + esc(m.locality) + ', ' + esc(m.country) + '</div></div><div class="field"><label>Solde</label><div class="input" style="background:#f8fbfc">' + fmt.money(m.wallet) + '</div></div></div>' +
              '<label class="form-label">Bénéficiaires (' + m.beneficiaries.length + ')</label>' + (m.beneficiaries.map(function (b) { return '<div class="activity-item"><div class="avatar avatar-sm" style="background:' + (m.color || '#0f766e') + '">' + fmt.initials(b.name) + '</div><div class="ac-body"><strong>' + esc(b.name) + '</strong><small>' + esc(b.relation) + (b.age ? ' · ' + b.age + ' ans' : '') + '</small></div>' + fmt.badge('active') + '</div>'; }).join('') || V.empty('◌', 'Aucun bénéficiaire', '')) });
        });
        IDM.on('[data-action="export"]', 'click', function () {
          IDM.csv('membres-idimeps.csv', ['Matricule', 'Nom', 'Localité', 'Rôle', 'Formule', 'Solde', 'Statut'],
            ctx.db.members.map(function (m) { return [m.matricule, m.name, m.locality, m.role, m.plan, m.wallet, fmt.statusLabel(m.status)]; }));
        });
      }
    },

    contributions: {
      title: 'Cotisations', icon: 'wallet', label: 'Cotisations',
      render: function (ctx) {
        var db = ctx.db, type = IDM.app.state.contribFilter || 'all';
        var list = db.contributions.filter(function (c) { return type === 'all' || c.type === type; }).sort(function (a, b) { return new Date(b.date) - new Date(a.date); });
        var rows = list.slice(0, 120).map(function (c) {
          return '<tr><td><strong>' + esc(c.ref) + '</strong><div class="tiny muted">' + fmt.dateTime(c.date) + '</div></td><td>' + esc(c.payerName) + '</td><td>' + esc(c.beneficiaryName) + '</td>' +
            '<td>' + esc(c.method) + '</td><td><span class="badge badge-muted">' + esc(c.type) + '</span></td><td class="strong">' + fmt.money(c.received) + '</td><td>' + fmt.badge(c.status) + '</td></tr>';
        });
        return V.pageHead('Toutes les cotisations', 'Flux financiers entrants, toutes origines confondues.',
            '<button class="btn btn-ghost" data-action="export">' + V.icon('pdf') + ' Export CSV</button>') +
          '<div class="kpi-grid kpi-3">' + V.stat('Montant total', fmt.money(db.contributions.reduce(function (a, c) { return a + c.received; }, 0)), db.contributions.length + ' opérations', 'wallet') +
            V.stat('Cotisations locales', fmt.money(db.contributions.filter(function (c) { return c.type === 'cotisation'; }).reduce(function (a, c) { return a + c.received; }, 0)), 'versements réguliers', 'chart') +
            V.stat('Diaspora', fmt.money(db.contributions.filter(function (c) { return c.type === 'diaspora'; }).reduce(function (a, c) { return a + c.received; }, 0)), 'transferts internationaux', 'send') + '</div>' +
          '<div class="tabs">' + [['all', 'Toutes'], ['cotisation', 'Cotisations'], ['diaspora', 'Diaspora'], ['don', 'Dons']].map(function (t) { return '<button class="tab ' + (type === t[0] ? 'active' : '') + '" data-filter="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div>' +
          V.panel('Journal des contributions', 'Références uniques et horodatage intégral', V.table(['Référence', 'Contributeur', 'Bénéficiaire', 'Moyen', 'Type', 'Montant reçu', 'Statut'], rows, 'Aucune contribution.'));
      },
      after: function (ctx) {
        IDM.on('[data-filter]', 'click', function () { IDM.app.state.contribFilter = this.dataset.filter; IDM.app.render(); });
        IDM.on('[data-action="export"]', 'click', function () {
          IDM.csv('cotisations-idimeps.csv', ['Référence', 'Date', 'Contributeur', 'Moyen', 'Type', 'Montant FCFA'],
            ctx.db.contributions.map(function (c) { return [c.ref, fmt.dateTime(c.date), c.payerName, c.method, c.type, c.received]; }));
        });
      }
    },

    providers: {
      title: 'Établissements partenaires', icon: 'building', label: 'Prestataires',
      render: function (ctx) {
        var cards = ctx.db.providers.map(function (p) {
          var nb = ctx.db.requests.filter(function (r) { return r.providerId === p.id; }).length;
          var paid = ctx.db.payments.filter(function (x) { return x.providerId === p.id; }).reduce(function (a, x) { return a + x.amount; }, 0);
          return '<div class="ben-card" style="flex-wrap:wrap;align-items:flex-start"><div class="avatar" style="background:#0369a1">' + V.icon('building').replace('<svg', '<svg style="width:18px;height:18px"') + '</div>' +
            '<div style="flex:1"><strong>' + esc(p.name) + '</strong><small>' + esc(p.type) + ' · ' + esc(p.locality) + '</small><small>' + esc(p.contact) + '</small></div>' + fmt.badge(p.status === 'actif' ? 'active' : 'pending') +
            '<div style="width:100%;border-top:1px dashed var(--line);margin-top:6px;padding-top:10px;display:flex;justify-content:space-between;font-size:12px"><span class="muted">' + nb + ' demande(s)</span><strong>' + fmt.money(paid) + ' payés</strong></div></div>';
        }).join('');
        return V.pageHead('Établissements partenaires', 'Hôpitaux, cliniques, centres de santé, pharmacies et laboratoires.',
            '<button class="btn btn-primary" data-action="add">' + V.icon('plus') + ' Ajouter un partenaire</button>') +
          V.panel('Réseau de soins', ctx.db.providers.length + ' établissement(s) conventionné(s)', '<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:12px">' + cards + '</div>');
      },
      after: function (ctx) {
        IDM.on('[data-action="add"]', 'click', function () {
          ui.modal({ title: 'Ajouter un établissement partenaire', size: 'small',
            content: '<div class="field"><label>Nom de l’établissement <span class="req">*</span></label><input class="input" id="pName"></div>' +
              '<div class="form-grid"><div class="field"><label>Type</label><select class="select" id="pType"><option>Hôpital</option><option>Clinique</option><option>Centre de santé</option><option>Pharmacie</option><option>Laboratoire</option></select></div>' +
              '<div class="field"><label>Localité</label><input class="input" id="pLocality"></div></div>' +
              '<div class="field"><label>Contact</label><input class="input" id="pContact"></div>',
            onConfirm: function (root, close) {
              var name = $('#pName', root).value.trim(); if (!name) { ui.toast('Le nom est obligatoire.', 'warning'); return false; }
              store.update(function (db) {
                db.providers.push({ id: store.uid('p'), name: name, type: $('#pType', root).value, locality: $('#pLocality', root).value || '—', contact: $('#pContact', root).value || '—', email: '', status: 'en cours', since: new Date().toISOString() });
                log.audit(db, ctx.user.name, 'Partenaire ajouté', name + ' — convention en cours');
              });
              close(); ui.toast('Partenaire ajouté. Convention en cours.', 'success'); IDM.app.render();
            }
          });
        });
      }
    },

    rules: {
      title: 'Règles de couverture', icon: 'shield', label: 'Règles de couverture',
      render: function (ctx) {
        var r = ctx.db.rules;
        return V.pageHead('Règles de couverture', 'Paramètres appliqués lors de l’analyse automatique des demandes.',
            '<button class="btn btn-primary" data-action="save">Enregistrer les règles</button>') +
          V.panel('Plafonds par type de soins', 'Montants maximaux remboursables en FCFA',
            '<div class="form-grid">' + Object.keys(r.ceilings).map(function (k) {
              return '<div class="field"><label>' + esc(k) + '</label><div class="input-group"><input class="input" type="number" min="0" step="1000" data-ceiling="' + esc(k) + '" value="' + r.ceilings[k] + '"><span class="addon">FCFA</span></div></div>';
            }).join('') + '</div>') +
          '<div class="mt-3">' + V.panel('Autres paramètres', 'Délais, frais et exclusions', '<div class="form-grid">' +
            '<div class="field"><label>Délai de carence (jours)</label><input class="input" type="number" id="waitingDays" min="0" value="' + r.waitingDays + '"></div>' +
            '<div class="field"><label>Frais diaspora (%)</label><input class="input" type="number" id="diasporaFees" min="0" max="20" step="0.5" value="' + r.diasporaFees + '"></div>' +
            '<div class="field"><label>Taux 1 EUR en FCFA</label><input class="input" type="number" id="exchangeRate" min="1" value="' + r.exchangeRate + '"></div>' +
            '<div class="field"><label>Paiement direct obligatoire</label><select class="select" id="directPayment"><option value="1" ' + (r.directPayment ? 'selected' : '') + '>Oui</option><option value="0" ' + (!r.directPayment ? 'selected' : '') + '>Non</option></select></div>' +
            '<div class="field col-span-2"><label>Soins exclus (séparés par une virgule)</label><input class="input" id="exclusions" value="' + esc(r.exclusions.join(', ')) + '"></div>' +
            '</div><div class="notice notice-warn"><span class="notice-icon">⚠</span><div>Toute modification est horodatée dans le journal d’audit et s’applique immédiatement aux nouvelles demandes.</div></div>') + '</div>';
      },
      after: function (ctx) {
        IDM.on('[data-action="save"]', 'click', function () {
          var ceilings = {};
          $$('[data-ceiling]').forEach(function (i) { ceilings[i.dataset.ceiling] = Number(i.value) || 0; });
          store.update(function (db) {
            db.rules.ceilings = ceilings;
            db.rules.waitingDays = Number($('#waitingDays').value) || 0;
            db.rules.diasporaFees = Number($('#diasporaFees').value) || 0;
            db.rules.exchangeRate = Number($('#exchangeRate').value) || 1;
            db.rules.directPayment = $('#directPayment').value === '1';
            db.rules.exclusions = $('#exclusions').value.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
            log.audit(db, ctx.user.name, 'Règles de couverture modifiées', 'Plafonds et paramètres mis à jour');
          });
          ui.toast('Règles enregistrées et tracées.', 'success');
        });
      }
    },

    reports: {
      title: 'Rapports d’impact', icon: 'chart', label: 'Rapports',
      render: function (ctx) {
        var db = ctx.db;
        var total = db.contributions.reduce(function (a, c) { return a + c.received; }, 0);
        var paid = db.requests.filter(function (r) { return r.status === 'paid'; });
        var paidAmount = db.payments.reduce(function (a, p) { return a + p.amount; }, 0);
        var colors = ['#0d9488', '#2563eb', '#f59e0b', '#7c3aed'];
        var types = ['Consultation', 'Hospitalisation', 'Pharmacie', 'Laboratoire'];
        var parts = types.map(function (t, i) { return { label: t, value: paid.filter(function (r) { return r.careType === t; }).reduce(function (a, r) { return a + (r.invoice ? r.invoice.amount : r.estimate); }, 0), color: colors[i] }; }).filter(function (p) { return p.value > 0; });
        var rows = db.providers.map(function (p) {
          var amount = db.payments.filter(function (x) { return x.providerId === p.id; }).reduce(function (a, x) { return a + x.amount; }, 0);
          return '<tr><td><strong>' + esc(p.name) + '</strong></td><td>' + esc(p.type) + '</td><td>' + esc(p.locality) + '</td><td>' + db.requests.filter(function (r) { return r.providerId === p.id; }).length + '</td><td class="strong">' + fmt.money(amount) + '</td></tr>';
        });
        return V.pageHead('Rapports d’impact', 'Synthèse communiquée aux membres, à la diaspora et aux partenaires.',
            '<button class="btn btn-ghost" data-action="print">' + V.icon('pdf') + ' Imprimer</button><button class="btn btn-primary" data-action="export">Exporter les données (CSV)</button>') +
          '<div class="kpi-grid">' + V.stat('Membres inscrits', db.members.length, 'dans ' + new Set(db.members.map(function (m) { return m.locality; })).size + ' localités', 'users') +
            V.stat('Total collecté', fmt.money(total), db.contributions.length + ' transactions', 'wallet') +
            V.stat('Patients pris en charge', paid.length, 'soins financés', 'heart') +
            V.stat('Versé aux prestataires', fmt.money(paidAmount), 'paiements directs', 'check') + '</div>' +
          '<div class="panel-grid equal">' + V.panel('Types de soins financés', 'Répartition des montants réglés', IDM.chart.donut(parts, 'Soins', fmt.compact(paidAmount))) +
            V.panel('Collecte mensuelle', '12 derniers mois', IDM.chart.area(IDM.monthly(db.contributions, 'date', 'received', 12).map(function (d) { return d.value; }), IDM.monthly(db.contributions, 'date', 'received', 12).map(function (d) { return d.label; }))) + '</div>' +
          V.panel('Activité par établissement partenaire', 'Transparence sur les décaissements', V.table(['Établissement', 'Type', 'Localité', 'Demandes', 'Montant payé'], rows, 'Aucun partenaire.'));
      },
      after: function (ctx) {
        IDM.on('[data-action="print"]', 'click', function () { window.print(); });
        IDM.on('[data-action="export"]', 'click', function () {
          IDM.csv('rapport-impact-idimeps.csv', ['Indicateur', 'Valeur'], [
            ['Membres inscrits', ctx.db.members.length], ['Total collecté FCFA', ctx.db.contributions.reduce(function (a, c) { return a + c.received; }, 0)],
            ['Patients pris en charge', ctx.db.requests.filter(function (r) { return r.status === 'paid'; }).length],
            ['Montant payé aux prestataires', ctx.db.payments.reduce(function (a, p) { return a + p.amount; }, 0)],
            ['Contributions diaspora', ctx.db.contributions.filter(function (c) { return c.type === 'diaspora'; }).length]
          ]);
        });
      }
    },

    audit: {
      title: 'Journal d’audit', icon: 'file', label: 'Journal d’audit',
      render: function (ctx) {
        var db = ctx.db;
        var q = (IDM.app.state.auditQuery || '').toLowerCase();
        var list = db.audit.filter(function (a) { return !q || (a.actor + ' ' + a.action + ' ' + a.detail + ' ' + a.ref).toLowerCase().indexOf(q) >= 0; });
        var rows = list.map(function (a) {
          return '<tr><td><strong>' + esc(a.ref) + '</strong></td><td>' + fmt.dateTime(a.date) + '</td><td>' + esc(a.actor) + '</td><td>' + esc(a.action) + '</td><td>' + esc(a.detail) + '</td></tr>';
        });
        return V.pageHead('Journal d’audit', 'Traçabilité intégrale des actions sensibles.',
            '<button class="btn btn-ghost" data-action="export">' + V.icon('pdf') + ' Export CSV</button>') +
          V.panel('Événements enregistrés', list.length + ' entrée(s)',
            '<div class="toolbar"><div class="search-box"><input class="input" id="auditSearch" placeholder="Rechercher une action, un acteur…" value="' + esc(IDM.app.state.auditQuery || '') + '"></div></div>' +
            V.table(['Référence', 'Date', 'Acteur', 'Action', 'Détail'], rows, 'Aucun événement.'));
      },
      after: function (ctx) {
        $('#auditSearch').addEventListener('input', function () { IDM.app.state.auditQuery = this.value; IDM.app.render(); var el = $('#auditSearch'); if (el) { el.focus(); el.setSelectionRange(this.value.length, this.value.length); } });
        IDM.on('[data-action="export"]', 'click', function () { IDM.csv('journal-audit-idimeps.csv', ['Référence', 'Date', 'Acteur', 'Action', 'Détail'], ctx.db.audit.map(function (a) { return [a.ref, fmt.dateTime(a.date), a.actor, a.action, a.detail]; })); });
      }
    },

    transparency: transparencyView,

    notifications: IDM.views.member ? IDM.views.member.notifications : null,

    profile: {
      title: 'Profil administrateur', icon: 'settings', label: 'Mon profil',
      render: function (ctx) {
        var db = ctx.db;
        return V.pageHead('Profil administrateur', 'Identité, permissions et sécurité du compte.') +
          '<div class="panel-grid equal">' +
          V.panel('Identité', 'Compte de la mutuelle', '<div style="display:flex;gap:14px;align-items:center;margin-bottom:18px"><div class="avatar avatar-lg" style="background:#0f766e">' + fmt.initials(ctx.user.name) + '</div><div><h3>' + esc(ctx.user.name) + '</h3><div class="tiny muted">' + esc(ctx.user.email) + '</div>' + '<span class="badge badge-purple">Administration</span></div></div>' +
            '<div class="settings-row"><div><strong>Rôle</strong><small>Administrateur · accès complet à la gouvernance</small></div></div>' +
            '<div class="settings-row"><div><strong>Connexion</strong><small>' + fmt.dateTime(ctx.session.loginAt) + '</small></div></div>' +
            '<div class="settings-row"><div><strong>Permissions</strong><small>Validation, paiement, règles, rapports, audit</small></div></div>') +
          V.panel('Sécurité et gouvernance', 'Règles actives sur la plateforme', '<div class="notice notice-info"><span class="notice-icon">i</span><div>La séparation des rôles impose que la validation médicale et l’exécution du paiement soient effectuées par deux comptes distincts.</div></div>' +
            '<div class="settings-row mt-2"><div><strong>Événements tracés</strong><small>' + db.audit.length + ' entrées dans le journal d’audit</small></div></div>' +
            '<div class="settings-row"><div><strong>Paiement direct</strong><small>' + (db.rules.directPayment ? 'Obligatoire pour tous les prestataires' : 'Non obligatoire') + '</small></div></div>' +
            '<div class="settings-row"><div><strong>Déconnexion</strong><small>Fermer la session de travail</small></div><button class="btn btn-danger btn-sm" data-action="logout">Se déconnecter</button></div>') + '</div>';
      },
      after: function () { IDM.on('[data-action="logout"]', 'click', function () { IDM.session.logout(); }); }
    }
  };

  views._invoiceModal = invoiceModal;
  views.renderTransparency = renderTransparency;
  views._renderTransparency = renderTransparency;
  IDM.views.admin = views;
})();
