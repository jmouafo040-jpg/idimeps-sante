/* IDIMEPS-Santé — Espace membre */
(function () {
  'use strict';
  var IDM = window.IDM;
  IDM.views = IDM.views || {};
  var V = IDM.view, esc = IDM.esc, fmt = IDM.fmt, ui = IDM.ui, log = IDM.log, store = IDM.store;
  var $ = IDM.$, $$ = IDM.$$;
  function t(key, fallback, vars) {
    return (IDM.tr && typeof IDM.tr === 'function') ? IDM.tr(key, fallback, vars) : fallback;
  }
  function currentLang() {
    try { return (IDM.i18n && IDM.i18n.getLanguage) ? (IDM.i18n.getLanguage() || 'fr') : 'fr'; }
    catch (e) { return 'fr'; }
  }
  function numberLabel(value, digits) {
    var text = (Number(value) || 0).toFixed(digits == null ? 1 : digits);
    return String(currentLang()).toLowerCase().indexOf('en') === 0 ? text : text.replace('.', ',');
  }
  function monthsLabel(value) {
    return numberLabel(value, 1) + ' ' + t('costs.months', 'mois');
  }
  function costsCategoryLabel(code) {
    var map = {
      PREMIUM_SAVING: 'fees', FEE_ALREADY_OPTIMIZED: 'fees',
      BUDGET_GAP: 'budget', BUDGET_OK: 'budget', HIGH_CARE_COST: 'budget',
      LOW_RUNWAY: 'wallet', PENDING_GAP: 'wallet', PENDING_COVERED: 'wallet',
      NO_RECENT_CONTRIBUTION: 'regularity', CARE_CONCENTRATION: 'allocation',
      NEW_MEMBER_WAITING: 'rules'
    };
    var fallbacks = {
      fees: 'Frais et formule', budget: 'Budget de soins', wallet: 'Solde et demandes',
      regularity: 'Régularité des cotisations', allocation: 'Répartition des soins',
      rules: 'Règles de couverture'
    };
    var key = map[code] || 'budget';
    return t('costs.category.' + key, fallbacks[key]);
  }

  function openContribution(ctx) {
    var pay = IDM.pay;
    ui.modal({
      title: 'Nouvelle cotisation', subtitle: 'Alimentez votre épargne santé', size: 'wide',
      content: '<div class="form-grid">' +
        '<div class="field"><label>Montant (FCFA) <span class="req">*</span></label><div class="input-group"><input class="input" id="cAmount" type="number" min="1000" step="500" placeholder="25 000"><span class="addon">FCFA</span></div></div>' +
        '<div class="field"><label>Canal enregistré</label><select class="select" id="cMethod"><option>Mobile Money</option><option>Carte bancaire</option><option>Virement bancaire</option><option>Agence ABIHO</option></select></div>' +
        '<div class="field col-span-2"><label>Bénéficiaire concerné</label><select class="select" id="cBen">' + ctx.member.beneficiaries.map(function (b) { return '<option value="' + esc(b.id) + '">' + esc(b.name) + ' · ' + esc(b.relation) + '</option>'; }).join('') + '</select></div>' +
        '<div class="field col-span-2"><label>Motif (facultatif)</label><input class="input" id="cNote" placeholder="Ex. Cotisation mensuelle"></div>' +
        '</div>' + pay.modeBlock({ userId: ctx.user.id, kind: 'contribution' }) +
        '<div id="cFees" class="mt-3"></div>' +
        '<div class="notice notice-info mt-3"><span class="notice-icon">i</span><div>Le montant crédité correspond au versement moins les frais de service. Un reçu numérique est généré après paiement.</div></div>',
      confirmText: 'Continuer vers le paiement',
      onOpen: function (root, close) {
        function update() {
          var amount = Number($('#cAmount', root).value) || 0;
          var calc = pay.feeFor('contribution', amount, { userId: ctx.user.id });
          $('#cFees', root).innerHTML = '<div class="pay-summary compact">' +
            '<div class="ts-row"><span>Montant versé</span><strong>' + fmt.money(amount) + '</strong></div>' +
            '<div class="ts-row"><span>Frais (' + (calc.rate * 100).toFixed(1).replace('.', ',') + ' %)</span><strong>− ' + fmt.money(calc.fee) + '</strong></div>' +
            '<div class="ts-row big"><span>Crédité sur le compte santé</span><strong>' + fmt.money(calc.net) + '</strong></div></div>';
        }
        $('#cAmount', root).addEventListener('input', update);
        update();
        var link = $('[data-action="premium"]', root);
        if (link) link.addEventListener('click', function () { close(); IDM.app.go('premium'); });
      },
      onConfirm: function (root, close) {
        var amount = Number($('#cAmount', root).value);
        if (!amount || amount < 1000) { ui.toast('Le montant minimum est de 1 000 FCFA.', 'warning'); return false; }
        if (pay.modeValue(root) === 'premium' && !pay.isPremium(ctx.user.id)) {
          ui.toast('L’abonnement Premium est nécessaire pour bénéficier des frais réduits.', 'warning');
          return false;
        }
        var benId = $('#cBen', root).value;
        var ben = ctx.member.beneficiaries.find(function (b) { return b.id === benId; });
        var note = $('#cNote', root).value.trim() || 'Cotisation volontaire';
        var method = $('#cMethod', root).value;
        return pay.checkout({
          kind: 'contribution', userId: ctx.user.id, memberId: ctx.member.id,
          amount: amount, currency: 'XAF', customerName: ctx.user.name, customerEmail: ctx.user.email,
          description: 'Cotisation épargne santé', metadata: { beneficiaryId: benId, note: note }
        }).then(function (session) {
          var credited = Number(session.netAmount) || amount;
          var fee = Number(session.fees) || 0;
          var ref = 'COT-' + new Date().getFullYear() + '-' + String(1200 + ctx.db.contributions.length);
          store.update(function (db) {
            db.contributions.unshift({
              id: store.uid('c'), ref: ref, payerId: ctx.member.id, payerName: ctx.member.name,
              beneficiaryId: benId, beneficiaryName: ben ? ben.name : ctx.member.name,
              receiverMemberId: ctx.member.id, amount: amount, currency: 'XAF', fees: fee, received: credited,
              method: method + (session.provider ? ' · ' + session.provider : ''), type: 'cotisation',
              date: new Date().toISOString(), status: 'completed', note: note,
              paymentSessionId: session.id, paymentRef: session.ref
            });
            var m = db.members.find(function (x) { return x.id === ctx.member.id; });
            if (m) m.wallet += credited;
            log.audit(db, ctx.user.name, 'Contribution enregistrée', ref + ' — ' + fmt.money(amount) + ' · frais ' + fmt.money(fee) + (session.premiumApplied ? ' · Premium' : ''));
            log.notify(db, ctx.user.id, 'Compte alimenté', 'Votre cotisation de ' + fmt.money(amount) + ' a été enregistrée (net ' + fmt.money(credited) + '). Reçu ' + ref, 'success');
          });
          close(); ui.toast('Paiement confirmé. Votre solde a été mis à jour.', 'success');
          if (IDM.app) IDM.app.render();
          return true;
        });
      }
    });
  }

  function openRequest(ctx) {
    ui.modal({
      title: 'Demande de prise en charge', subtitle: 'Déclarer un soin auprès d’un prestataire partenaire', size: 'wide',
      content: '<div class="form-grid">' +
        '<div class="field"><label>Établissement partenaire <span class="req">*</span></label><select class="select" id="qProvider">' + ctx.db.providers.filter(function (p) { return p.status === 'actif'; }).map(function (p) { return '<option value="' + p.id + '">' + esc(p.name) + ' · ' + esc(p.type) + '</option>'; }).join('') + '</select></div>' +
        '<div class="field"><label>Patient / bénéficiaire <span class="req">*</span></label><select class="select" id="qBen">' + ctx.member.beneficiaries.map(function (b) { return '<option value="' + esc(b.id) + '">' + esc(b.name) + ' · ' + esc(b.relation) + '</option>'; }).join('') + '</select></div>' +
        '<div class="field"><label>Type de soins</label><select class="select" id="qType"><option>Consultation</option><option>Hospitalisation</option><option>Pharmacie</option><option>Laboratoire</option></select></div>' +
        '<div class="field"><label>Coût estimatif (FCFA)</label><div class="input-group"><input class="input" id="qEstimate" type="number" min="1000" step="500" placeholder="30 000"><span class="addon">FCFA</span></div></div>' +
        '<div class="field col-span-2"><label>Motif / diagnostic <span class="req">*</span></label><input class="input" id="qDiagnosis" placeholder="Ex. Paludisme simple, consultation de suivi…"></div>' +
        '<div class="field col-span-2"><label>Documents joints (noms séparés par une virgule)</label><input class="input" id="qDocs" placeholder="Carte de membre, Ordonnance…"></div>' +
        '<div class="field col-span-2"><label class="checkline"><input type="checkbox" id="qCredit"><span>Demander un crédit-santé si le solde est insuffisant</span></label></div>' +
        '</div>',
      confirmText: 'Envoyer la demande',
      onConfirm: function (root, close) {
        var diagnosis = $('#qDiagnosis', root).value.trim();
        if (!diagnosis) { ui.toast('Indiquez le motif de la consultation.', 'warning'); return false; }
        var benId = $('#qBen', root).value;
        var ben = ctx.member.beneficiaries.find(function (b) { return b.id === benId; });
        var ref = 'PC-' + new Date().getFullYear() + '-' + String(200 + ctx.db.requests.length);
        store.update(function (db) {
          db.requests.unshift({
            id: store.uid('r'), ref: ref, memberId: ctx.member.id, patientName: ben ? ben.name : ctx.member.name,
            beneficiaryId: benId, providerId: $('#qProvider', root).value, diagnosis: diagnosis,
            careType: $('#qType', root).value, estimate: Number($('#qEstimate', root).value) || 0,
            creditNeed: $('#qCredit', root).checked,
            documents: $('#qDocs', root).value.split(',').map(function (s) { return s.trim(); }).filter(Boolean),
            status: 'pending', createdAt: new Date().toISOString(), invoice: null
          });
          log.audit(db, ctx.user.name, 'Demande de prise en charge', ref + ' — ' + diagnosis);
          log.notify(db, 'u4', 'Nouvelle demande', ref + ' déposée par ' + ctx.member.name + '.', 'warning');
          log.notify(db, ctx.user.id, 'Demande transmise', 'Votre demande ' + ref + ' est analysée par la mutuelle.', 'info');
        });
        close(); ui.toast('Demande envoyée à la mutuelle.', 'success');
        if (IDM.app) IDM.app.render();
      }
    });
  }

  function receiptModal(contribution) {
    ui.modal({
      title: 'Reçu numérique', subtitle: contribution.ref, size: 'small', hideConfirm: true, cancelText: 'Fermer',
      content: '<div class="receipt"><div class="receipt-head"><div><h3>ABIHO · IDIMEPS-Santé</h3><div class="ref">Reçu de cotisation · ' + esc(contribution.ref) + '</div></div><div class="badge badge-ok">Payé</div></div>' +
        '<div class="receipt-row"><span>Date</span><strong>' + fmt.dateTime(contribution.date) + '</strong></div>' +
        '<div class="receipt-row"><span>Contributeur</span><strong>' + esc(contribution.payerName) + '</strong></div>' +
        '<div class="receipt-row"><span>Bénéficiaire</span><strong>' + esc(contribution.beneficiaryName) + '</strong></div>' +
        '<div class="receipt-row"><span>Moyen de paiement</span><strong>' + esc(contribution.method) + '</strong></div>' +
        '<div class="receipt-row"><span>Motif</span><strong>' + esc(contribution.note || '—') + '</strong></div>' +
        '<div class="receipt-total"><span>Montant reçu</span><strong>' + fmt.money(contribution.received) + '</strong></div>' +
        '<p class="tiny muted mt-3 mb-0">Document généré électroniquement par la plateforme IDIMEPS-Santé. Référence unique vérifiable dans le journal d’audit.</p></div>',
      onOpen: function (root, close) {
        var btn = document.createElement('button');
        btn.className = 'btn btn-soft'; btn.textContent = '⎙ Imprimer';
        btn.onclick = function () { window.print(); };
        root.querySelector('.modal-foot').insertBefore(btn, root.querySelector('.modal-foot').firstChild);
      }
    });
  }

  /* -------------------- VUES -------------------- */
  var views = {
    dashboard: {
      title: 'Tableau de bord', icon: 'home', label: 'Vue d’ensemble',
      render: function (ctx) {
        var m = ctx.member, db = ctx.db;
        var contribs = db.contributions.filter(function (c) { return c.payerId === m.id || c.receiverMemberId === m.id; });
        var total = contribs.filter(function (c) { return c.receiverMemberId === m.id; }).reduce(function (a, c) { return a + c.received; }, 0);
        var reqs = db.requests.filter(function (r) { return r.memberId === m.id; });
        var financed = reqs.filter(function (r) { return r.status === 'paid'; });
        var recent = contribs.slice().sort(function (a, b) { return new Date(b.date) - new Date(a.date); }).slice(0, 5);
        var monthlyData = IDM.monthly(contribs.filter(function (c) { return c.receiverMemberId === m.id; }), 'date', 'received', 6);
        var parts = [
          { label: 'Cotisations', value: contribs.filter(function (c) { return c.type === 'cotisation' && c.receiverMemberId === m.id; }).reduce(function (a, c) { return a + c.received; }, 0), color: '#0d9488' },
          { label: 'Diaspora', value: contribs.filter(function (c) { return c.type === 'diaspora' && c.receiverMemberId === m.id; }).reduce(function (a, c) { return a + c.received; }, 0), color: '#2563eb' },
          { label: 'Dons solidaires', value: contribs.filter(function (c) { return c.type === 'don' && c.receiverMemberId === m.id; }).reduce(function (a, c) { return a + c.received; }, 0), color: '#f59e0b' }
        ];
        var acts = recent.map(function (c) {
          return V.activity(c.type === 'diaspora' ? '↗' : '+', c.type === 'diaspora' ? 'blue' : '',
            c.type === 'diaspora' ? 'Transfert de ' + c.payerName : (c.note || 'Cotisation'),
            fmt.date(c.date) + ' · ' + c.method, '+' + fmt.money(c.received), true);
        }).join('');
        var paidActs = db.payments.filter(function (p) {
          var r = db.requests.find(function (x) { return x.id === p.requestId; });
          return r && r.memberId === m.id;
        }).map(function (p) {
          var r = db.requests.find(function (x) { return x.id === p.requestId; });
          return V.activity('✚', 'blue', 'Paiement · ' + r.patientName, fmt.date(p.date) + ' · ' + (db.providers.find(function (x) { return x.id === p.providerId; }) || {}).name, '−' + fmt.money(p.amount), false);
        }).join('');
        var banner = IDM.pay.isPremium(ctx.user.id) ? '' : '<div class="premium-banner"><div class="pb-ic">✦</div><div><strong>Passez à Premium et réduisez vos frais de cotisation de 80 %</strong><small>Dès 2 500 FCFA/mois · sans engagement en mode démonstration</small></div><button class="btn btn-sm btn-solid" data-action="go-premium">Découvrir</button></div>';
        return V.pageHead(t('views.member.hello', 'Bonjour') + ' ' + m.name.split(' ')[0], t('views.member.subtitle', 'Voici l’état de votre épargne santé et de vos prises en charge.'),
            '<button class="btn btn-primary" data-action="contribute">' + V.icon('plus') + ' Cotiser</button><button class="btn btn-ghost" data-action="new-request">Demander une prise en charge</button>') +
          banner +
          '<div class="kpi-grid">' +
            V.stat('Solde disponible', fmt.money(m.wallet), 'Plan ' + m.plan, 'wallet') +
            V.stat('Total cotisé', fmt.money(total), contribs.length + ' opérations', 'chart', { up: true, text: '+12%' }) +
            V.stat('Soins financés', financed.length, 'depuis votre adhésion', 'heart') +
            V.stat('Bénéficiaires', m.beneficiaries.length, 'couvert par votre compte', 'users') +
          '</div>' +
          '<div class="panel-grid"><div class="wallet-card"><small>Compte d’épargne santé · ' + esc(m.matricule) + '</small><div class="balance">' + fmt.money(m.wallet) + '</div>' +
            '<div class="wallet-meta"><div><small>Bénéficiaires couverts</small><strong>' + m.beneficiaries.length + ' personnes</strong></div><div><small>Statut du dossier</small><strong>' + (m.status === 'active' ? 'Validé ✓' : 'En cours de validation') + '</strong></div><div><small>Localité</small><strong>' + esc(m.locality) + '</strong></div></div>' +
            '<div class="wallet-actions"><button class="btn btn-sm btn-solid" data-action="contribute">Alimenter mon compte</button><button class="btn btn-sm" data-action="go-contributions">Voir l’historique</button><button class="btn btn-sm" data-action="go-requests">Mes soins</button></div></div>' +
            V.panel('Activité récente', 'Derniers mouvements de votre compte', (acts + paidActs) || V.empty('◌', 'Aucun mouvement', 'Vos cotisations apparaîtront ici.'), '<button class="link-btn" data-action="go-contributions">Tout voir →</button>') + '</div>' +
          '<div class="panel-grid equal">' +
            V.panel('Évolution des cotisations', '6 derniers mois', IDM.chart.bars(monthlyData)) +
            V.panel('Origine des fonds', 'Répartition de vos versements', IDM.chart.donut(parts, 'Total reçu', fmt.compact(total))) +
          '</div>' +
          V.panel('Demandes de prise en charge', 'Suivi des soins de vos bénéficiaires',
            (reqs.length ? reqs.slice(0, 4).map(function (r) {
              return V.activity(r.status === 'paid' ? '✓' : r.status === 'rejected' ? '×' : '✚', r.status === 'paid' ? '' : r.status === 'rejected' ? 'red' : 'blue',
                r.patientName + ' · ' + r.diagnosis, r.ref + ' · ' + fmt.date(r.createdAt) + ' · ' + fmt.statusLabel(r.status), '', false);
            }).join('') : V.empty('◌', 'Aucune demande', 'Vous pouvez déclarer un soin depuis le bouton ci-dessus.')),
            '<button class="link-btn" data-action="go-requests">Gérer mes demandes →</button>') +
          '<div style="height:18px"></div>';
      },
      after: function (ctx) {
        IDM.on('[data-action="contribute"]', 'click', function () { openContribution(ctx); });
        IDM.on('[data-action="new-request"]', 'click', function () { openRequest(ctx); });
        IDM.on('[data-action="go-contributions"]', 'click', function () { IDM.app.go('contributions'); });
        IDM.on('[data-action="go-requests"]', 'click', function () { IDM.app.go('requests'); });
        IDM.on('[data-action="go-premium"]', 'click', function () { IDM.app.go('premium'); });
      }
    },

    contributions: {
      title: 'Mes cotisations', icon: 'wallet', label: 'Cotisations',
      render: function (ctx) {
        var list = ctx.db.contributions.filter(function (c) { return c.payerId === ctx.member.id || c.receiverMemberId === ctx.member.id; })
          .sort(function (a, b) { return new Date(b.date) - new Date(a.date); });
        var total = list.filter(function (c) { return c.receiverMemberId === ctx.member.id; }).reduce(function (a, c) { return a + c.received; }, 0);
        var rows = list.map(function (c) {
          return '<tr><td><div class="table-user"><div><strong>' + esc(c.ref) + '</strong><small>' + fmt.dateTime(c.date) + '</small></div></div></td>' +
            '<td><strong>' + esc(c.note || c.type) + '</strong><div class="tiny muted">' + esc(c.beneficiaryName) + '</div></td>' +
            '<td>' + esc(c.method) + '</td><td>' + fmt.badge(c.status) + '</td>' +
            '<td class="strong">' + fmt.money(c.received) + '</td>' +
            '<td><div class="row-actions"><button class="icon-btn" data-receipt="' + c.id + '" title="Voir le reçu">▧</button></div></td></tr>';
        });
        return V.pageHead('Mes cotisations', 'Historique complet et reçus numériques de vos versements.',
            '<button class="btn btn-primary" data-action="contribute">' + V.icon('plus') + ' Nouvelle cotisation</button>') +
          '<div class="kpi-grid kpi-3">' + V.stat('Total versé', fmt.money(total), 'sur ' + list.length + ' opérations', 'wallet') +
            V.stat('Ce mois-ci', fmt.money(list.filter(function (c) { var d = new Date(c.date), n = new Date(); return d.getMonth() === n.getMonth() && d.getFullYear() === n.getFullYear(); }).reduce(function (a, c) { return a + c.received; }, 0)), 'cotisations reçues', 'chart') +
            V.stat('Dernier versement', list.length ? fmt.money(list[0].received) : '—', list.length ? fmt.date(list[0].date) : '—', 'check') + '</div>' +
          V.panel('Historique des paiements', 'Chaque opération possède une référence unique', V.table(['Référence', 'Motif', 'Moyen', 'Statut', 'Montant', ''], rows, 'Aucune cotisation enregistrée.'));
      },
      after: function (ctx) {
        IDM.on('[data-action="contribute"]', 'click', function () { openContribution(ctx); });
        IDM.on('[data-receipt]', 'click', function () {
          var c = ctx.db.contributions.find(function (x) { return x.id === this.dataset.receipt; }.bind(this));
          if (c) receiptModal(c);
        });
      }
    },

    beneficiaries: {
      title: 'Bénéficiaires', icon: 'users', label: 'Bénéficiaires',
      render: function (ctx) {
        var cards = ctx.member.beneficiaries.map(function (b) {
          return '<div class="ben-card"><div class="avatar" style="background:' + (ctx.member.color || '#0f766e') + '">' + fmt.initials(b.name) + '</div>' +
            '<div><strong>' + esc(b.name) + '</strong><small>' + esc(b.relation) + (b.age ? ' · ' + b.age + ' ans' : '') + '</small></div><span class="badge badge-ok">Couvert</span></div>';
        }).join('');
        return V.pageHead('Mes bénéficiaires', 'Les personnes couvertes par votre épargne santé.',
            '<button class="btn btn-primary" data-action="add">' + V.icon('plus') + ' Ajouter un bénéficiaire</button>') +
          V.panel('Famille et proches couverts', ctx.member.beneficiaries.length + ' bénéficiaire(s) enregistré(s)', '<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px">' + cards + '</div>') +
          '<div class="mt-3 notice notice-info"><span class="notice-icon">i</span><div>Les bénéficiaires doivent être validés par la mutuelle avant toute prise en charge. Vous pouvez suivre leurs soins depuis l’espace « Demandes ».</div></div>';
      },
      after: function (ctx) {
        IDM.on('[data-action="add"]', 'click', function () {
          ui.modal({
            title: 'Ajouter un bénéficiaire', size: 'small',
            content: '<div class="field"><label>Nom complet <span class="req">*</span></label><input class="input" id="bName" placeholder="Ex. Chantal Ngando"></div>' +
              '<div class="form-grid"><div class="field"><label>Lien de parenté</label><select class="select" id="bRel"><option>Enfant</option><option>Conjoint(e)</option><option>Parent</option><option>Sœur / Frère</option><option>Autre proche</option></select></div>' +
              '<div class="field"><label>Âge</label><input class="input" type="number" id="bAge" min="0" max="110"></div></div>',
            onConfirm: function (root, close) {
              var name = $('#bName', root).value.trim();
              if (!name) { ui.toast('Le nom est obligatoire.', 'warning'); return false; }
              store.update(function (db) {
                var m = db.members.find(function (x) { return x.id === ctx.member.id; });
                m.beneficiaries.push({ id: store.uid('b'), name: name, relation: $('#bRel', root).value, age: Number($('#bAge', root).value) || 0, home: true });
                log.audit(db, ctx.user.name, 'Bénéficiaire ajouté', name);
              });
              close(); ui.toast('Bénéficiaire ajouté.', 'success'); IDM.app.render();
            }
          });
        });
      }
    },

    requests: {
      title: 'Demandes de soins', icon: 'heart', label: 'Demandes de soins',
      render: function (ctx) {
        var list = ctx.db.requests.filter(function (r) { return r.memberId === ctx.member.id; }).sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); });
        var cards = list.map(function (r) {
          var prov = ctx.db.providers.find(function (p) { return p.id === r.providerId; });
          return '<div class="request-card"><div class="req-top"><div><div class="req-title">' + esc(r.patientName) + ' · ' + esc(r.diagnosis) + '</div><div class="req-ref">' + esc(r.ref) + ' · ' + esc(r.careType) + '</div></div>' + fmt.badge(r.status) + '</div>' +
            '<div class="req-meta"><div><small>Établissement</small><strong>' + esc(prov ? prov.name : '—') + '</strong></div><div><small>Déposée le</small><strong>' + fmt.date(r.createdAt) + '</strong></div><div><small>Estimation</small><strong>' + fmt.money(r.estimate) + '</strong></div>' +
            (r.invoice ? '<div><small>Facture finale</small><strong>' + fmt.money(r.invoice.amount) + '</strong></div>' : '') + '</div>' +
            (r.decisionNote ? '<div class="notice notice-info mt-2"><span class="notice-icon">i</span><div>' + esc(r.decisionNote) + '</div></div>' : '') +
            '<div class="req-foot"><span class="tiny muted">' + (r.authorizationRef ? 'Autorisation : ' + esc(r.authorizationRef) : 'En attente d’analyse par la mutuelle') + '</span>' +
            '<button class="btn btn-ghost btn-sm" data-detail="' + r.id + '">Voir le détail</button></div></div>';
        }).join('');
        return V.pageHead('Demandes de prise en charge', 'Suivi des soins de vos bénéficiaires.',
            '<button class="btn btn-primary" data-action="new-request">' + V.icon('plus') + ' Nouvelle demande</button>') +
          '<div class="kpi-grid kpi-3">' + V.stat('Demandes', list.length, 'toutes catégories', 'file') +
            V.stat('En cours', list.filter(function (r) { return r.status === 'pending' || r.status === 'approved' || r.status === 'invoiced'; }).length, 'à suivre', 'bell') +
            V.stat('Prises en charge', list.filter(function (r) { return r.status === 'paid'; }).length, 'payées aux prestataires', 'check') + '</div>' +
          V.panel('Mes demandes', 'Chaque décision est tracée dans le journal d’audit', cards || V.empty('✚', 'Aucune demande', 'Déclarez un soin pour lancer une prise en charge.'));
      },
      after: function (ctx) {
        IDM.on('[data-action="new-request"]', 'click', function () { openRequest(ctx); });
        IDM.on('[data-detail]', 'click', function () {
          var r = ctx.db.requests.find(function (x) { return x.id === this.dataset.detail; }.bind(this));
          if (!r) return;
          var prov = ctx.db.providers.find(function (p) { return p.id === r.providerId; });
          ui.modal({
            title: 'Détail de la demande · ' + r.ref, size: 'wide', hideConfirm: true, cancelText: 'Fermer',
            content: '<div class="form-grid">' +
              '<div class="field"><label>Patient</label><div class="input" style="background:#f8fbfc">' + esc(r.patientName) + '</div></div>' +
              '<div class="field"><label>Statut</label><div>' + fmt.badge(r.status) + '</div></div>' +
              '<div class="field"><label>Établissement</label><div class="input" style="background:#f8fbfc">' + esc(prov ? prov.name : '—') + '</div></div>' +
              '<div class="field"><label>Type de soins</label><div class="input" style="background:#f8fbfc">' + esc(r.careType) + '</div></div>' +
              '<div class="field col-span-2"><label>Diagnostic</label><div class="input" style="background:#f8fbfc">' + esc(r.diagnosis) + '</div></div>' +
              '<div class="field"><label>Estimation</label><div class="input" style="background:#f8fbfc">' + fmt.money(r.estimate) + '</div></div>' +
              '<div class="field"><label>Documents</label><div class="input" style="background:#f8fbfc">' + esc((r.documents || []).join(', ') || '—') + '</div></div>' +
              '</div>' + (r.invoice ? '<div class="notice notice-ok"><span class="notice-icon">✓</span><div>Facture finale de ' + fmt.money(r.invoice.amount) + ' soumise le ' + fmt.date(r.invoice.date) + ' par ' + esc(r.invoice.submittedBy) + '.</div></div>' : '')
          });
        });
      }
    },

    costs: {
      title: 'Frais de soins', icon: 'chart', label: 'Frais de soins',
      render: function (ctx) {
        var a = IDM.costAdvisor.analyze(ctx);
        var money = fmt.money;
        var run = a.wallet.runwayMonths;
        var pct = IDM.costAdvisor.pct;
        var alloc = a.allocation.map(function (item) {
          var width = Math.max(4, Math.round(item.share * 100));
          return '<div style="display:flex;align-items:center;gap:10px;margin:11px 0">' +
            '<div style="width:118px;font-weight:600;font-size:13px">' + esc(item.careType) + '</div>' +
            '<div style="flex:1;height:10px;background:#e6eef0;border-radius:999px;overflow:hidden"><div style="height:100%;width:' + width + '%;background:linear-gradient(90deg,#14b8a6,#0f766e)"></div></div>' +
            '<div style="width:128px;text-align:right;font-size:13px"><strong>' + money(item.amount) + '</strong><div class="tiny muted">' + Math.round(item.share * 100) + ' %</div></div></div>';
        }).join('');
        var recs = a.recommendations.map(function (r) {
          var tone = r.level === 'warn' ? 'amber' : (r.level === 'ok' ? '' : 'blue');
          var icon = r.level === 'warn' ? '!' : (r.level === 'ok' ? '✓' : 'i');
          var message = t('costs.rec.' + r.code, r.message, r.vars);
          return '<div class="activity-item"><div class="activity-ic ' + tone + '">' + icon + '</div>' +
            '<div class="ac-body"><strong>' + esc(message) + '</strong>' +
            '<small>' + esc(costsCategoryLabel(r.code)) + '</small></div></div>';
        }).join('');
        var forecast = a.forecast.map(function (item) { return { label: item.label, value: item.amount }; });
        var premiumFoot = a.member.premium
          ? t('costs.premiumActive', 'Taux réduit déjà actif')
          : (a.fees.annualSavingXaf > 0 && a.fees.paybackMonths > 0
            ? t('costs.payback', 'Retour sur {n} mois', { n: numberLabel(a.fees.paybackMonths, 1) })
            : t('costs.noSaving', 'Pas d’économie estimée'));
        return V.pageHead(t('costs.title', 'Gestion personnalisée des frais de soins'),
            t('costs.subtitle', 'Une analyse locale de votre épargne, de vos cotisations et de vos soins. Aucune décision automatique.'),
            '<button class="btn btn-primary" data-action="contribute">' + V.icon('plus') + ' ' + esc(t('costs.addContribution', 'Cotiser')) + '</button>' +
            '<button class="btn btn-ghost" data-action="go-premium">' + esc(t('costs.seePremium', 'Voir Premium')) + '</button>') +
          '<div class="notice notice-info"><span class="notice-icon">i</span><div><strong>' +
            esc(t('costs.advisory', 'Conseil personnalisé, jamais automatique.')) + '</strong> ' +
            esc(t('costs.advisoryBody', 'Les montants ci-dessous sont calculés à partir de vos données locales. Ils ne déclenchent ni validation, ni paiement, et ne remplacent pas un avis médical.')) +
          '</div></div>' +
          '<div class="kpi-grid">' +
            V.stat(t('costs.recommended', 'Budget soins recommandé'), money(a.budget.recommendedMonthlyXaf),
              t('costs.current', 'Actuel : {amount}', { amount: money(a.budget.currentMonthlyXaf) }), 'wallet') +
            V.stat(t('costs.savings', 'Économie Premium estimée'),
              a.fees.annualSavingXaf > 0 ? '+' + money(a.fees.annualSavingXaf) + t('costs.perYear', '/an') : '—',
              premiumFoot, 'chart') +
            V.stat(t('costs.runway', 'Autonomie du solde'),
              run === null ? '—' : monthsLabel(run),
              t('costs.balance', 'Solde : {amount}', { amount: money(a.wallet.balanceXaf) }), 'shield') +
            V.stat(t('costs.effectiveRate', 'Taux de frais effectif'),
              a.fees.effectiveRate > 0 ? pct(a.fees.effectiveRate) : '—',
              t('costs.rates', 'Standard {std} · Premium {prem}', { std: pct(a.fees.standardRate), prem: pct(a.fees.premiumRate) }), 'cash') +
          '</div>' +
          '<div class="panel-grid equal">' +
            V.panel(t('costs.allocation', 'Répartition conseillée'), t('costs.allocationSub', 'Budget mensuel par type de soin'), alloc || V.empty('◌', t('costs.noAllocation', 'Pas encore de répartition'), '')) +
            V.panel(t('costs.forecast', 'Projection à 3 mois'), t('costs.forecastSub', 'Estimation fondée sur votre historique'), IDM.chart.bars(forecast)) +
          '</div>' +
          V.panel(t('costs.recommendations', 'Recommandations personnalisées'), t('costs.recommendationsSub', 'Par ordre de priorité, pour votre situation'), recs || V.empty('✓', t('costs.noRecommendations', 'Aucune recommandation'), '')) +
          '<div class="panel"><div class="panel-head"><div><h3>' + esc(t('costs.explainTitle', 'Explication par l’IA locale')) + '</h3><p>' +
            esc(t('costs.explainSub', 'Le modèle local explique les calculs à partir de la documentation indexée.')) + '</p></div>' +
            '<button class="btn btn-soft btn-sm" data-action="explain-costs">' + esc(t('costs.explainBtn', 'Expliquer mes frais')) + '</button></div>' +
            '<div id="costExplanation">' + esc(t('costs.explainIntro', 'Cliquez pour obtenir une explication en langage simple. L’IA ne décide pas et n’exécute aucun paiement.')) + '</div>' +
          '</div>' +
          '<div class="notice notice-warn mt-3"><span class="notice-icon">⚠</span><div>' +
            esc(t('costs.disclaimer', 'Conseil indicatif généré localement. La gestion des frais et toute décision de prise en charge restent humaines.')) +
          '</div></div>';
      },
      after: function (ctx) {
        IDM.on('[data-action="contribute"]', 'click', function () { openContribution(ctx); });
        IDM.on('[data-action="go-premium"]', 'click', function () { IDM.app.go('premium'); });
        IDM.on('[data-action="explain-costs"]', 'click', function () {
          var button = this, out = $('#costExplanation');
          if (!out || button.disabled) return;
          var analysis = IDM.costAdvisor.analyze(ctx);
          var lang = currentLang();
          var narrative = IDM.costAdvisor.narrative(analysis, lang);
          function render(complement, sources) {
            if (!out.isConnected) return;
            out.innerHTML = '<div class="notice notice-info"><span class="notice-icon">i</span><div>' +
              '<div style="white-space:normal">' + esc(narrative) + (complement ? ' ' + esc(complement) : '') + '</div>' +
              (sources ? '<div class="tiny muted mt-1"><strong>' + esc(t('costs.sources', 'Sources locales :')) + '</strong> ' + sources + '</div>' : '') +
              '<div class="tiny muted mt-1">' + esc(complement
                ? t('costs.explainDisclaimer', 'Réponse indicative issue de la documentation locale. Aucune décision, aucun paiement, aucun avis médical.')
                : t('costs.narrativeOnly', 'Explication déterministe calculée à partir de vos données. Le complément documentaire local n’est pas disponible pour cette question.')) +
              '</div></div></div>';
          }
          /* L'explication déterministe s'affiche immédiatement : elle ne dépend
           * d'aucun service. Le LLM local, lent sur CPU, ne fait qu'ajouter un
           * complément documentaire s'il produit une réponse pertinente. */
          render('', '');
          button.disabled = true;
          IDM.costAdvisor.explain(analysis, lang).then(function (result) {
            button.disabled = false;
            if (!result || !result.available) return;
            var sources = (result.sources || []).map(function (s) {
              var item = s && typeof s === 'object' ? s : { id: s, source: s };
              return '<code>' + esc(String(item.id || 'S')) + ' · ' + esc(String(item.source || '—').slice(0, 120)) + '</code>';
            }).join(' ');
            render(result.answer, sources);
          });
        });
      }
    },

    notifications: {
      title: 'Notifications', icon: 'bell', label: 'Notifications',
      render: function (ctx) {
        var list = IDM.query(ctx.user.role).notificationsFor(ctx.user.id);
        var items = list.map(function (n) {
          return '<div class="activity-item"><div class="activity-ic ' + (n.type === 'success' ? '' : n.type === 'warning' ? 'amber' : n.type === 'impact' ? 'purple' : 'blue') + '">' + (n.type === 'success' ? '✓' : n.type === 'warning' ? '⚠' : '✉') + '</div>' +
            '<div class="ac-body"><strong>' + esc(n.title) + (n.read ? '' : ' <span class="badge badge-info">Nouveau</span>') + '</strong><small>' + esc(n.body) + '</small></div><div class="tiny muted nowrap">' + fmt.ago(n.date) + '</div></div>';
        }).join('');
        return V.pageHead('Notifications', 'Toutes les alertes concernant votre compte santé.',
            '<button class="btn btn-ghost btn-sm" data-action="read-all">Tout marquer comme lu</button>') +
          V.panel('Fil d’actualité', list.length + ' notification(s)', items || V.empty('✉', 'Aucune notification', 'Vous serez informé de chaque mouvement.'));
      },
      after: function (ctx) {
        IDM.on('[data-action="read-all"]', 'click', function () {
          store.update(function (db) { db.notifications.forEach(function (n) { if (n.userId === ctx.user.id) n.read = true; }); });
          ui.toast('Notifications marquées comme lues.', 'success'); IDM.app.render();
        });
      }
    },

    profile: {
      title: 'Mon profil', icon: 'settings', label: 'Mon profil',
      render: function (ctx) {
        var m = ctx.member;
        return V.pageHead('Mon profil', 'Informations d’identification et préférences du compte.') +
          '<div class="panel-grid equal">' +
          V.panel('Identité', 'Numéro d’immatriculation unique', '<div style="display:flex;gap:15px;align-items:center;margin-bottom:20px"><div class="avatar avatar-lg" style="background:' + (m.color || '#0f766e') + '">' + fmt.initials(m.name) + '</div><div><h3>' + esc(m.name) + '</h3><div class="tiny muted">' + esc(m.matricule) + '</div>' + fmt.badge(m.status) + '</div></div>' +
            '<div class="settings-row"><div><strong>Adresse e-mail</strong><small>' + esc(m.email) + '</small></div></div>' +
            '<div class="settings-row"><div><strong>Téléphone</strong><small>' + esc(m.phone) + '</small></div></div>' +
            '<div class="settings-row"><div><strong>Localité</strong><small>' + esc(m.locality) + ', ' + esc(m.country) + '</small></div></div>' +
            '<div class="settings-row"><div><strong>Formule</strong><small>' + esc(m.plan) + '</small></div></div>' +
            '<div class="settings-row"><div><strong>Membre depuis</strong><small>' + fmt.date(m.joinedAt) + '</small></div></div>') +
          V.panel('Sécurité et données', 'Informations de démonstration', '<div class="notice notice-warn"><span class="notice-icon">⚠</span><div>Cette plateforme est une démonstration locale. Les comptes et données sont conservés dans le navigateur et ne doivent pas être utilisés pour de véritables transactions financières ou médicales.</div></div>' +
            '<div class="settings-row mt-2"><div><strong>Journal d’audit</strong><small>' + ctx.db.audit.length + ' événements tracés</small></div></div>' +
            '<div class="settings-row"><div><strong>Notifications</strong><small>' + IDM.query(ctx.user.role).notificationsFor(ctx.user.id).filter(function (n) { return !n.read; }).length + ' non lues</small></div><button class="btn btn-ghost btn-sm" data-action="go-notifications">Voir</button></div>' +
            '<div class="settings-row"><div><strong>Déconnexion</strong><small>Fermer cet espace de travail</small></div><button class="btn btn-danger btn-sm" data-action="logout">Se déconnecter</button></div>') +
          '</div>';
      },
      after: function (ctx) {
        IDM.on('[data-action="go-notifications"]', 'click', function () { IDM.app.go('notifications'); });
        IDM.on('[data-action="logout"]', 'click', function () { IDM.session.logout(); });
      }
    }
  };

  IDM.views.member = views;
})();
