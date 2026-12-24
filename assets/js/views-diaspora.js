/* IDIMEPS-Santé — Espace diaspora */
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

  function rates(db) {
    return { EUR: db.rules.exchangeRate || 656, USD: 605, GBP: 785, CHF: 690 };
  }

  function openSend(ctx) {
    var pay = IDM.pay, r = rates(ctx.db);
    ui.modal({
      title: 'Envoyer de l’argent santé', subtitle: 'Transfert transparent vers un proche ou le fonds solidaire', size: 'wide',
      content: '<div class="form-grid">' +
        '<div class="field"><label>Montant à envoyer <span class="req">*</span></label><div class="input-group"><input class="input" id="sAmount" type="number" min="10" step="10" value="100"><span class="addon" id="sCurrencyLabel">EUR</span></div></div>' +
        '<div class="field"><label>Devise</label><select class="select" id="sCurrency"><option>EUR</option><option>USD</option><option>GBP</option><option>CHF</option></select></div>' +
        '<div class="field col-span-2"><label>Destination <span class="req">*</span></label><select class="select" id="sBen">' +
          ctx.member.beneficiaries.map(function (b) { return '<option value="' + esc(b.id) + '">' + esc(b.name) + ' · ' + esc(b.relation) + (b.linkedMember ? ' (compte MCS connecté)' : '') + '</option>'; }).join('') +
          '<option value="solidary">Fonds solidaire communautaire</option></select></div>' +
        '<div class="field col-span-2"><label>Canal enregistré</label><select class="select" id="sMethod"><option>Carte bancaire</option><option>Transfert international</option><option>Virement bancaire</option></select></div>' +
        '</div>' + pay.modeBlock({ userId: ctx.user.id, kind: 'diaspora' }) +
        '<div class="transfer-summary mt-3" id="sSummary"></div>',
      confirmText: 'Continuer vers le paiement',
      onOpen: function (root, close) {
        function update() {
          var amount = Number($('#sAmount', root).value) || 0;
          var cur = $('#sCurrency', root).value;
          var calc = pay.feeFor('diaspora', amount, { userId: ctx.user.id });
          var received = Math.round(calc.net * r[cur]);
          $('#sCurrencyLabel', root).textContent = cur;
          $('#sSummary', root).innerHTML = '<div class="ts-row"><span>Montant envoyé</span><strong>' + amount.toFixed(2).replace('.', ',') + ' ' + cur + '</strong></div>' +
            '<div class="ts-row"><span>Frais (' + (calc.rate * 100).toFixed(1).replace('.', ',') + ' %)</span><strong>− ' + calc.fee.toFixed(2).replace('.', ',') + ' ' + cur + '</strong></div>' +
            '<div class="ts-row"><span>Taux de conversion</span><strong>1 ' + cur + ' = ' + fmt.num(r[cur]) + ' FCFA</strong></div>' +
            '<div class="ts-row big"><span>Crédité à la mutuelle</span><strong>' + fmt.money(received) + '</strong></div>';
          root._received = received; root._fee = calc.fee;
        }
        ['#sAmount', '#sCurrency'].forEach(function (sel) {
          $(sel, root).addEventListener('input', update);
          $(sel, root).addEventListener('change', update);
        });
        var link = $('[data-action="premium"]', root);
        if (link) link.addEventListener('click', function () { close(); IDM.app.go('premium'); });
        update();
      },
      onConfirm: function (root, close) {
        var amount = Number($('#sAmount', root).value);
        if (!amount || amount < 10) { ui.toast('Le montant minimum est de 10 unités de devise.', 'warning'); return false; }
        if (pay.modeValue(root) === 'premium' && !pay.isPremium(ctx.user.id)) {
          ui.toast('L’abonnement Premium est nécessaire pour bénéficier des frais réduits.', 'warning');
          return false;
        }
        var cur = $('#sCurrency', root).value, benId = $('#sBen', root).value, method = $('#sMethod', root).value;
        var ben = ctx.member.beneficiaries.find(function (b) { return b.id === benId; });
        var receiverId = benId === 'solidary' ? 'm1' : (ben && ben.linkedMember ? ben.linkedMember : 'm1');
        var receiver = ctx.db.members.find(function (m) { return m.id === receiverId; });
        return pay.checkout({
          kind: 'diaspora', userId: ctx.user.id, memberId: receiverId,
          amount: amount, currency: cur, customerName: ctx.user.name, customerEmail: ctx.user.email,
          description: benId === 'solidary' ? 'Don au fonds solidaire' : 'Soutien familial · ' + (ben ? ben.name : 'proche'),
          metadata: { beneficiaryId: benId }
        }).then(function (session) {
          var fee = Number(session.fees) || 0;
          var net = Number(session.netAmount) || amount;
          var received = Math.round(net * r[cur]);
          var ref = 'COT-' + new Date().getFullYear() + '-' + String(1200 + ctx.db.contributions.length);
          store.update(function (db) {
            db.contributions.unshift({
              id: store.uid('c'), ref: ref, payerId: ctx.member.id, payerName: ctx.member.name,
              beneficiaryId: benId, beneficiaryName: benId === 'solidary' ? 'Fonds solidaire' : ben.name,
              receiverMemberId: receiverId, amount: amount, currency: cur, fees: fee,
              received: received, method: method + (session.provider ? ' · ' + session.provider : ''),
              type: benId === 'solidary' ? 'don' : 'diaspora', date: new Date().toISOString(),
              status: 'completed', note: benId === 'solidary' ? 'Don au fonds solidaire' : 'Soutien familial',
              paymentSessionId: session.id, paymentRef: session.ref
            });
            var m = db.members.find(function (x) { return x.id === receiverId; });
            if (m) m.wallet += received;
            log.audit(db, ctx.user.name, 'Transfert diaspora', ref + ' — ' + amount + ' ' + cur + ' → ' + fmt.money(received) + (session.premiumApplied ? ' · Premium' : ''));
            log.notify(db, ctx.user.id, 'Transfert confirmé', fmt.money(received) + ' crédités sur le compte de ' + (receiver ? receiver.name : 'la mutuelle') + '.', 'success');
            var receiverUser = db.users.find(function (u) { return u.memberId === receiverId; });
            if (receiverUser) log.notify(db, receiverUser.id, 'Compte alimenté', ctx.member.name + ' a envoyé ' + fmt.money(received) + ' pour votre épargne santé.', 'success');
          });
          close(); ui.toast('Transfert confirmé et crédité sur le compte santé.', 'success');
          if (IDM.app) IDM.app.render();
          return true;
        });
      }
    });
  }

  function impactData(ctx) {
    var db = ctx.db, m = ctx.member;
    var linkedIds = m.beneficiaries.map(function (b) { return b.linkedMember; }).filter(Boolean);
    var reqs = db.requests.filter(function (r) { return r.status === 'paid' && linkedIds.indexOf(r.memberId) >= 0; });
    var payments = db.payments.filter(function (p) { return reqs.some(function (r) { return r.id === p.requestId; }); });
    return { linkedIds: linkedIds, requests: reqs, payments: payments };
  }

  var views = {
    dashboard: {
      title: 'Tableau de bord', icon: 'home', label: 'Vue d’ensemble',
      render: function (ctx) {
        var db = ctx.db, m = ctx.member;
        var sent = db.contributions.filter(function (c) { return c.payerId === m.id; }).sort(function (a, b) { return new Date(b.date) - new Date(a.date); });
        var total = sent.reduce(function (a, c) { return a + c.received; }, 0);
        var impact = impactData(ctx);
        var impactAmount = impact.payments.reduce(function (a, p) { return a + p.amount; }, 0);
        var acts = sent.slice(0, 5).map(function (c) {
          return V.activity('↗', c.type === 'don' ? 'purple' : 'blue', c.type === 'don' ? 'Don solidaire' : 'Transfert vers ' + c.beneficiaryName,
            fmt.date(c.date) + ' · ' + c.method + ' · ' + c.currency, '+' + fmt.money(c.received), true);
        }).join('');
        var alerts = IDM.query('diaspora').notificationsFor(ctx.user.id).filter(function (n) { return n.type === 'impact'; }).slice(0, 3).map(function (n) {
          return V.activity('✚', 'purple', n.title, n.body, '', false);
        }).join('');
        var banner = IDM.pay.isPremium(ctx.user.id) ? '' : '<div class="premium-banner purple"><div class="pb-ic">✦</div><div><strong>Premium Diaspora : réduisez vos frais de transfert de 75 %</strong><small>Dès 5 €/mois · rapports d’impact avancés inclus</small></div><button class="btn btn-sm btn-solid" data-action="go-premium">Découvrir</button></div>';
        return V.pageHead(t('views.diaspora.hello', 'Bonjour') + ' ' + m.name.split(' ')[0], t('views.diaspora.subtitle', 'Votre soutien, de la diaspora jusqu’aux soins au pays.'),
            '<button class="btn btn-primary" data-action="send">' + V.icon('send') + ' Envoyer de l’argent</button><button class="btn btn-ghost" data-action="go-impact">Voir mon impact</button>') +
          banner +
          '<div class="kpi-grid">' +
            V.stat('Total envoyé', fmt.money(total), sent.length + ' transferts', 'send') +
            V.stat('Proches soutenus', m.beneficiaries.length, 'bénéficiaires déclarés', 'users') +
            V.stat('Soins financés', impact.requests.length, 'grâce à vos envois', 'heart') +
            V.stat('Montant utilisé', fmt.money(impactAmount), 'payé aux prestataires', 'check', { up: true, text: 'Trace' }) +
          '</div>' +
          '<div class="panel-grid"><div class="wallet-card"><small>Votre impact solidaire · ' + esc(m.matricule) + '</small><div class="balance">' + fmt.money(impactAmount) + '</div>' +
            '<div class="wallet-meta"><div><small>Patients accompagnés</small><strong>' + impact.requests.length + '</strong></div><div><small>Établissements payés</small><strong>' + new Set(impact.payments.map(function (p) { return p.providerId; })).size + '</strong></div><div><small>Pays de résidence</small><strong>' + esc(m.country) + '</strong></div></div>' +
            '<div class="wallet-actions"><button class="btn btn-sm btn-solid" data-action="send">Nouveau transfert</button><button class="btn btn-sm" data-action="go-relatives">Mes proches</button></div></div>' +
            V.panel('Derniers transferts', 'Montant reçu par la mutuelle après frais et conversion', acts || V.empty('↗', 'Aucun transfert', 'Envoyez votre premier soutien.'), '<button class="link-btn" data-action="go-send">Tout voir →</button>') + '</div>' +
          '<div class="panel-grid equal">' +
            V.panel('Évolution de vos envois', '6 derniers mois', IDM.chart.area(IDM.monthly(sent, 'date', 'received', 6).map(function (d) { return d.value; }), IDM.monthly(sent, 'date', 'received', 6).map(function (d) { return d.label; }))) +
            V.panel('Alertes d’utilisation', 'Lorsque vos fonds financent des soins', alerts || V.empty('✚', 'Aucune alerte', 'Vous serez notifié après chaque prise en charge.')) +
          '</div>';
      },
      after: function (ctx) {
        IDM.on('[data-action="send"]', 'click', function () { openSend(ctx); });
        IDM.on('[data-action="go-impact"]', 'click', function () { IDM.app.go('impact'); });
        IDM.on('[data-action="go-relatives"]', 'click', function () { IDM.app.go('relatives'); });
        IDM.on('[data-action="go-send"]', 'click', function () { IDM.app.go('send'); });
        IDM.on('[data-action="go-premium"]', 'click', function () { IDM.app.go('premium'); });
      }
    },

    send: {
      title: 'Envoyer de l’argent', icon: 'send', label: 'Nouveau transfert',
      render: function (ctx) {
        var db = ctx.db, r = rates(db), feeRate = (db.rules.diasporaFees || 2) / 100;
        var list = db.contributions.filter(function (c) { return c.payerId === ctx.member.id; }).sort(function (a, b) { return new Date(b.date) - new Date(a.date); });
        var rows = list.map(function (c) {
          return '<tr><td><strong>' + esc(c.ref) + '</strong><div class="tiny muted">' + fmt.dateTime(c.date) + '</div></td><td>' + esc(c.beneficiaryName) + '</td>' +
            '<td>' + esc(c.method) + '</td><td>' + fmt.money(c.amount, c.currency) + '</td><td class="tiny muted">' + fmt.money(c.fees, c.currency) + '</td><td class="strong">' + fmt.money(c.received) + '</td><td>' + fmt.badge(c.status) + '</td></tr>';
        });
        return V.pageHead('Envoyer de l’argent santé', 'Frais, conversion et affectation affichés avant confirmation.',
            '<button class="btn btn-primary" data-action="send">' + V.icon('plus') + ' Nouveau transfert</button>') +
          '<div class="transfer-hero">' +
            V.panel('Comment ça marche', 'Un transfert en quatre étapes', '<div class="timeline">' +
              '<div class="tl-item"><div class="tl-dot">1</div><div class="tl-content"><strong>Vous choisissez le montant</strong><small>Dans votre devise (EUR, USD, GBP, CHF).</small></div></div>' +
              '<div class="tl-item"><div class="tl-dot">2</div><div class="tl-content"><strong>Frais et conversion affichés</strong><small>' + feeRate * 100 + ' % de frais · 1 EUR = ' + fmt.num(r.EUR) + ' FCFA.</small></div></div>' +
              '<div class="tl-item"><div class="tl-dot">3</div><div class="tl-content"><strong>Le compte santé est crédité</strong><small>Le montant net est affecté au proche choisi.</small></div></div>' +
              '<div class="tl-item"><div class="tl-dot">4</div><div class="tl-content"><strong>Vous recevez une preuve</strong><small>Reçu numérique et alertes d’utilisation.</small></div></div></div>') +
            '<div class="transfer-summary"><div class="ts-row"><span>Devise principale</span><strong>EUR</strong></div><div class="ts-row"><span>Frais appliqués</span><strong>' + feeRate * 100 + ' %</strong></div><div class="ts-row"><span>Taux EUR → FCFA</span><strong>' + fmt.num(r.EUR) + '</strong></div><div class="ts-row big"><span>Total envoyé</span><strong>' + fmt.money(list.reduce(function (a, c) { return a + c.received; }, 0)) + '</strong></div><button class="btn btn-primary btn-block mt-3" data-action="send">Effectuer un transfert</button></div>' +
          '</div>' + V.panel('Historique des transferts', 'Toutes vos contributions depuis l’étranger', V.table(['Référence', 'Destination', 'Moyen', 'Envoyé', 'Frais', 'Reçu par la mutuelle', 'Statut'], rows, 'Aucun transfert.'));
      },
      after: function (ctx) { IDM.on('[data-action="send"]', 'click', function () { openSend(ctx); }); }
    },

    relatives: {
      title: 'Mes proches au pays', icon: 'users', label: 'Mes proches',
      render: function (ctx) {
        var db = ctx.db;
        var cards = ctx.member.beneficiaries.map(function (b) {
          var m = b.linkedMember ? db.members.find(function (x) { return x.id === b.linkedMember; }) : null;
          var last = db.contributions.filter(function (c) { return c.payerId === ctx.member.id && c.beneficiaryId === b.id; })
            .sort(function (a, c) { return new Date(c.date) - new Date(a.date); })[0];
          return '<div class="ben-card" style="flex-wrap:wrap"><div class="avatar" style="background:#2563eb">' + fmt.initials(b.name) + '</div>' +
            '<div><strong>' + esc(b.name) + '</strong><small>' + esc(b.relation) + (m ? ' · ' + esc(m.matricule) : '') + '</small></div><span class="badge badge-info">Suivi</span>' +
            '<div style="width:100%;border-top:1px dashed var(--line);padding-top:11px;margin-top:4px;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap">' +
            '<span class="tiny muted">Solde du compte : <strong style="color:var(--ink)">' + (m ? fmt.money(m.wallet) : 'Non connecté') + '</strong></span>' +
            '<span class="tiny muted">Dernier envoi : <strong style="color:var(--ink)">' + (last ? fmt.money(last.received) + ' · ' + fmt.date(last.date) : '—') + '</strong></span></div></div>';
        }).join('');
        return V.pageHead('Mes proches au pays', 'Bénéficiaires que vous soutenez et état de leur épargne santé.',
            '<button class="btn btn-primary" data-action="send">' + V.icon('send') + ' Alimenter un proche</button>') +
          V.panel('Bénéficiaires connectés', ctx.member.beneficiaries.length + ' proche(s)', '<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px">' + cards + '</div>') +
          '<div class="mt-3 notice notice-info"><span class="notice-icon">i</span><div>Vous recevez une notification à chaque utilisation des fonds envoyés. Les données médicales détaillées restent accessibles uniquement au membre et au personnel autorisé.</div></div>';
      },
      after: function (ctx) { IDM.on('[data-action="send"]', 'click', function () { openSend(ctx); }); }
    },

    impact: {
      title: 'Rapport d’impact', icon: 'chart', label: 'Rapport d’impact',
      render: function (ctx) {
        var impact = impactData(ctx), db = ctx.db;
        var amount = impact.payments.reduce(function (a, p) { return a + p.amount; }, 0);
        var colors = ['#0d9488', '#2563eb', '#f59e0b', '#7c3aed'];
        var types = ['Consultation', 'Hospitalisation', 'Pharmacie', 'Laboratoire'];
        var parts = types.map(function (t, i) {
          return { label: t, value: impact.requests.filter(function (r) { return r.careType === t; }).reduce(function (a, r) { return a + (r.invoice ? r.invoice.amount : r.estimate); }, 0), color: colors[i] };
        }).filter(function (p) { return p.value > 0; });
        var rows = impact.payments.map(function (p) {
          var r = db.requests.find(function (x) { return x.id === p.requestId; });
          var prov = db.providers.find(function (x) { return x.id === p.providerId; });
          return '<tr><td><strong>' + esc(p.ref) + '</strong><div class="tiny muted">' + fmt.date(p.date) + '</div></td><td>' + esc(r ? r.patientName : '—') + '</td><td>' + esc(r ? r.careType : '—') + '</td><td>' + esc(prov ? prov.name : '—') + '</td><td class="strong">' + fmt.money(p.amount) + '</td></tr>';
        });
        return V.pageHead('Rapport d’impact', 'Ce que vos contributions ont réellement financé.',
            '<button class="btn btn-ghost" data-action="export">' + V.icon('pdf') + ' Exporter le rapport</button><button class="btn btn-primary" data-action="send">Nouveau transfert</button>') +
          '<div class="kpi-grid">' + V.stat('Patients accompagnés', impact.requests.length, 'prises en charge', 'users') +
            V.stat('Soins financés', fmt.money(amount), 'payés directement', 'check') +
            V.stat('Établissements', new Set(impact.payments.map(function (p) { return p.providerId; })).size, 'prestataires partenaires', 'building') +
            V.stat('Période', '12 mois', 'rapport glissant', 'chart') + '</div>' +
          '<div class="panel-grid equal">' + V.panel('Répartition par type de soins', 'Selon les factures réglées', parts.length ? IDM.chart.donut(parts, 'Financé', fmt.compact(amount)) : V.empty('◌', 'Aucune donnée', 'Les soins financés apparaîtront ici.')) +
            V.panel('Traçabilité des paiements', 'Chaque paiement est lié à une demande validée', V.table(['Référence', 'Patient', 'Type de soins', 'Établissement', 'Montant'], rows, 'Aucun paiement lié à vos envois.')) + '</div>' +
          V.panel('Synthèse pour la diaspora', 'Rapport partageable avec la communauté', '<div class="notice notice-ok"><span class="notice-icon">✓</span><div><strong>' + fmt.money(amount) + '</strong> ont été versés directement à des établissements de santé partenaires pour des soins validés. Aucun espèces n’a été remis au patient. ' + ctx.member.beneficiaries.length + ' proche(s) bénéficient de votre soutien.</div></div>');
      },
      after: function (ctx) {
        IDM.on('[data-action="send"]', 'click', function () { openSend(ctx); });
        IDM.on('[data-action="export"]', 'click', function () {
          var impact = impactData(ctx);
          var rows = impact.payments.map(function (p) {
            var r = ctx.db.requests.find(function (x) { return x.id === p.requestId; });
            return [p.ref, fmt.date(p.date), r ? r.patientName : '', r ? r.careType : '', p.amount];
          });
          IDM.csv('rapport-impact-idimeps.csv', ['Référence', 'Date', 'Patient', 'Type de soins', 'Montant FCFA'], rows);
        });
      }
    },

    notifications: IDM.views.member ? IDM.views.member.notifications : null,
    profile: IDM.views.member ? IDM.views.member.profile : null
  };

  IDM.views.diaspora = views;
})();
