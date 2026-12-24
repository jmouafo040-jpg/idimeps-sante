/* IDIMEPS-Santé — Abonnement Premium et suivi de la facturation */
(function () {
  'use strict';
  var IDM = window.IDM;
  IDM.views = IDM.views || {};
  var V = IDM.view, esc = IDM.esc, fmt = IDM.fmt, ui = IDM.ui, log = IDM.log, store = IDM.store;
  var $ = IDM.$, $$ = IDM.$$, billing = window.IDM_BILLING;

  function money(value, currency) { return fmt.money(value, currency); }
  function rateLabel(rate) { return (rate * 100).toFixed(rate * 100 < 1 ? 1 : 0).replace('.', ',') + ' %'; }

  function activate(ctx, planId) {
    var plan = billing.planById(planId);
    if (!plan) return;
    ui.confirm('Activer ' + plan.name, 'Le paiement de ' + money(plan.amount, plan.currency) + ' sera lancé via l’opérateur choisi. En mode sandbox, aucun montant réel n’est débité.', function () {
      IDM.pay.subscribe(ctx.user.id, planId, {
        customerName: ctx.user.name, customerEmail: ctx.user.email, description: plan.name
      }).then(function () {
        store.update(function (db) {
          log.audit(db, ctx.user.name, 'Abonnement Premium activé', plan.name + ' — ' + money(plan.amount, plan.currency));
          log.notify(db, ctx.user.id, 'Bienvenue dans Premium', 'Vos frais réduits sont actifs immédiatement.', 'success');
        });
        ui.toast('Abonnement Premium activé. Vos frais réduits sont appliqués.', 'success');
        if (IDM.app) IDM.app.render();
      }).catch(function (e) {
        var msg = (e && e.message) || 'Activation impossible.';
        ui.toast(/annul/i.test(msg) ? 'Activation annulée.' : msg, /annul/i.test(msg) ? 'info' : 'error', 'Premium');
      });
    }, { confirmText: 'Payer et activer' });
  }

  function premiumView(ctx) {
    var pay = IDM.pay, isDia = ctx.user.role === 'diaspora';
    var kind = isDia ? 'diaspora' : 'contribution';
    var info = pay.premiumInfo(ctx.user.id) || {}, active = pay.isPremium(ctx.user.id);
    var std = billing.compute(kind, isDia ? 100 : 100000, false);
    var red = billing.compute(kind, isDia ? 100 : 100000, true);
    var exampleCurrency = isDia ? 'EUR' : 'XAF';
    var example = isDia ? 100 : 100000;

    var status = active
      ? '<div class="premium-status active"><div class="ps-mark">✦</div><div><small>Votre abonnement</small><h3>' + esc(info.planName || 'Premium') + '</h3><p>Actif jusqu’au <strong>' + fmt.date(info.expiresAt) + '</strong> · frais réduits appliqués sur vos opérations.</p></div><span class="badge badge-purple">Actif</span></div>'
      : '<div class="premium-status"><div class="ps-mark">✦</div><div><small>Votre abonnement</small><h3>Mode Payant</h3><p>Vous payez les frais standard à chaque opération. Passez à Premium pour économiser sur vos versements.</p></div><span class="badge badge-muted">Non abonné</span></div>';

    var comparison = '<div class="panel-grid equal">' +
      V.panel('Mode Payant', 'Frais standard par opération', '<div class="compare-box"><div class="cmp-rate">' + rateLabel(std.rate) + '</div><p>Sur un versement de ' + money(example, exampleCurrency) + '</p><div class="cmp-row"><span>Frais</span><strong>' + money(std.fee, exampleCurrency) + '</strong></div><div class="cmp-row"><span>Crédité</span><strong>' + money(std.net, exampleCurrency) + '</strong></div><div class="cmp-foot">Aucun abonnement requis</div></div>') +
      V.panel('Mode Premium', 'Frais réduits avec abonnement', '<div class="compare-box premium"><div class="cmp-rate">' + rateLabel(red.rate) + '</div><p>Sur un versement de ' + money(example, exampleCurrency) + '</p><div class="cmp-row"><span>Frais</span><strong>' + money(red.fee, exampleCurrency) + '</strong></div><div class="cmp-row"><span>Économie</span><strong class="saving">' + money(std.fee - red.fee, exampleCurrency) + '</strong></div><div class="cmp-foot">' + esc(info.planName || 'Abonnement Premium') + '</div></div>') +
      '</div>';

    function planCards(currency, title, subtitle) {
      var plans = pay.plans().filter(function (p) { return p.currency === currency; });
      if (!plans.length) return '';
      return '<div class="plan-section"><div class="plan-section-head"><h3>' + esc(title) + '</h3><p>' + esc(subtitle) + '</p></div><div class="plan-grid">' + plans.map(function (p) {
        var featured = p.days >= 365;
        return '<div class="plan-card ' + (featured ? 'featured' : '') + '">' +
          (p.badge || featured ? '<div class="plan-badge">' + esc(p.badge || 'Recommandé') + '</div>' : '') +
          '<h4>' + esc(p.name) + '</h4><div class="plan-price">' + money(p.amount, p.currency) + '<small>/' + (p.days >= 365 ? 'an' : 'mois') + '</small></div>' +
          '<ul class="plan-perks">' + p.perks.map(function (x) { return '<li>✓ ' + esc(x) + '</li>'; }).join('') + '</ul>' +
          '<button class="btn ' + (featured ? 'btn-primary' : 'btn-ghost') + ' btn-block" data-plan="' + esc(p.id) + '">' + (active ? 'Renouveler / changer' : 'Choisir cette formule') + '</button></div>';
      }).join('') + '</div></div>';
    }

    return V.pageHead('Abonnement Premium', 'Des frais réduits, des rapports avancés et un traitement prioritaire.',
        '<button class="btn btn-ghost btn-sm" data-action="refresh-premium">Actualiser mon statut</button>') +
      status + comparison +
      planCards('XAF', 'Formules au Cameroun', 'Idéales pour les cotisations locales en FCFA.') +
      planCards('EUR', 'Formules diaspora', 'Payez en devise et réduisez vos frais de transfert.') +
      '<div class="notice notice-info mt-3"><span class="notice-icon">i</span><div>' + esc(pay.config().note || 'Paiement sécurisé') + ' Le statut Premium est vérifié auprès du serveur de paiement lorsqu’il est disponible, sinon conservé localement en mode démonstration.</div></div>';
  }

  function afterPremium(ctx) {
    IDM.on('[data-plan]', 'click', function () { activate(ctx, this.dataset.plan); });
    IDM.on('[data-action="refresh-premium"]', 'click', function () {
      IDM.pay.refreshPremium(ctx.user.id).then(function () {
        ui.toast('Statut Premium actualisé.', 'success');
        if (IDM.app) IDM.app.render();
      });
    });
  }

  /* -------------------- Administration : facturation -------------------- */
  function billingView(ctx) {
    var cfg = IDM.pay.config();
    var providers = cfg.providers.map(function (p) {
      return '<div class="provider-chip ' + (p.enabled ? 'on' : 'off') + '"><div><strong>' + esc(p.label) + '</strong><small>' + esc(p.methods.join(', ')) + ' · ' + esc(p.hint) + '</small></div><span class="badge badge-' + (p.enabled ? 'ok' : 'muted') + '">' + (p.configured ? 'Configuré' : p.enabled ? 'Simulation' : 'Désactivé') + '</span></div>';
    }).join('');
    return V.pageHead('Facturation & paiements', 'Vue d’ensemble des sessions de paiement et des abonnements Premium.',
        '<button class="btn btn-ghost btn-sm" data-action="refresh-billing">↻ Actualiser</button>') +
      '<div class="panel-grid equal">' +
        V.panel('Environnement de paiement', 'Configuration active du serveur', '<div class="env-line"><span>Mode</span><strong>' + (cfg.mode === 'live' ? 'Production (live)' : 'Sandbox / démonstration') + '</strong></div><div class="env-line"><span>Devise de référence</span><strong>' + esc(cfg.currency) + '</strong></div><div class="env-line"><span>Serveur de paiement</span><strong>' + (IDM.pay.usingServer() ? 'Connecté' : 'Non connecté · repli local') + '</strong></div><div class="notice notice-warn mt-3"><span class="notice-icon">⚠</span><div>Les clés secrites ne sont jamais exposées au navigateur. En mode sandbox, aucun montant réel n’est débité.</div></div>') +
        V.panel('Opérateurs disponibles', 'Fournisseurs déclarés dans le serveur de paiement', '<div class="provider-list">' + providers + '</div>') +
      '</div>' +
      '<div id="billingStats" class="mt-3"></div>' +
      '<div id="billingSessions" class="mt-3"></div>' +
      '<div id="billingPremiums" class="mt-3"></div>';
  }

  function afterBilling(ctx) {
    function load() {
      Promise.all([IDM.pay.init(), IDM.pay.allSessions(), IDM.pay.allSubscriptions()]).then(function (results) {
        var sessions = results[1] || [];
        var paid = sessions.filter(function (s) { return s.status === 'paid'; });
        var revenue = paid.reduce(function (a, s) { return a + (Number(s.total) || 0); }, 0);
        var fees = paid.reduce(function (a, s) { return a + (Number(s.fees) || 0); }, 0);
        var pending = sessions.filter(function (s) { return s.status === 'pending'; }).length;
        var premiums = results[2] || {};
        var premiumList = Object.keys(premiums).map(function (k) { return Object.assign({ userId: k }, premiums[k]); })
          .filter(function (p) { return new Date(p.expiresAt).getTime() > Date.now(); });

        var stats = $('#billingStats');
        if (stats) stats.innerHTML = '<div class="kpi-grid kpi-4">' +
          V.stat('Paiements confirmés', paid.length, sessions.length + ' session(s) créée(s)', 'check') +
          V.stat('Montant traité', fmt.money(revenue), 'toutes devises confondues', 'cash') +
          V.stat('Frais collectés', fmt.money(fees), 'sur les opérations payées', 'wallet') +
          V.stat('Abonnés Premium', premiumList.length, pending + ' paiement(s) en attente', 'heart') + '</div>';

        var rows = sessions.slice().sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); }).slice(0, 40).map(function (s) {
          return '<tr><td><strong>' + esc(s.ref) + '</strong><div class="tiny muted">' + esc(s.id) + '</div></td>' +
            '<td>' + esc(({ contribution: 'Cotisation', diaspora: 'Transfert diaspora', premium: 'Abonnement Premium' })[s.kind] || s.kind) + '</td>' +
            '<td>' + esc(s.provider) + (s.premiumApplied ? ' <span class="badge badge-purple">Premium</span>' : '') + '</td>' +
            '<td>' + money(s.amount, s.currency) + '</td><td>' + money(s.fees, s.currency) + '</td>' +
            '<td>' + money(s.netAmount, s.currency) + '</td><td>' + fmt.badge(s.status === 'paid' ? 'paid' : s.status === 'pending' ? 'pending' : s.status === 'cancelled' ? 'rejected' : 'info') + '</td>' +
            '<td class="tiny muted">' + fmt.dateTime(s.createdAt) + '</td></tr>';
        });
        var holder = $('#billingSessions');
        if (holder) holder.innerHTML = V.panel('Sessions de paiement', 'Les montants et frais sont calculés côté serveur', V.table(['Référence', 'Type', 'Opérateur', 'Montant', 'Frais', 'Net', 'Statut', 'Date'], rows, 'Aucune session de paiement pour le moment.'));

        var prows = premiumList.map(function (p) {
          return '<tr><td><strong>' + esc(p.userId) + '</strong></td><td>' + esc(p.planName || p.planId || '—') + '</td><td>' + fmt.money(p.amount || 0, p.currency || 'XAF') + '</td><td>' + fmt.date(p.startedAt) + '</td><td>' + fmt.date(p.expiresAt) + '</td><td>' + fmt.badge('active') + '</td></tr>';
        });
        var holder2 = $('#billingPremiums');
        if (holder2) holder2.innerHTML = V.panel('Abonnés Premium', 'Abonnements actifs enregistrés par le serveur de paiement', V.table(['Utilisateur', 'Formule', 'Montant', 'Depuis', 'Expire le', 'Statut'], prows, 'Aucun abonnement Premium actif.'));
      }).catch(function () {
        var holder3 = $('#billingSessions');
        if (holder3) holder3.innerHTML = V.panel('Sessions de paiement', 'Serveur indisponible', V.empty('⚠', 'Données indisponibles', 'Le serveur de paiement n’est pas accessible. Démarrez-le avec « npm start » pour afficher les sessions.'));
      });
    }
    load();
    IDM.on('[data-action="refresh-billing"]', 'click', load);
  }

  var premiumDef = { title: 'Abonnement Premium', icon: 'heart', label: 'Premium', render: premiumView, after: afterPremium };
  var billingDef = { title: 'Facturation & paiements', icon: 'cash', label: 'Facturation', render: billingView, after: afterBilling };

  if (IDM.views.member) IDM.views.member.premium = premiumDef;
  if (IDM.views.diaspora) IDM.views.diaspora.premium = Object.assign({}, premiumDef, { label: 'Premium Diaspora' });
  if (IDM.views.admin) IDM.views.admin.billing = billingDef;
})();
