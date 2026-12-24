/* IDIMEPS-Santé — Navigation et rendu de l'espace de travail */
(function () {
  'use strict';
  var IDM = window.IDM, $ = IDM.$, $$ = IDM.$$, esc = IDM.esc;

  var ctx = IDM.boot();
  if (!ctx) return;

  var NAV = {
    member: [
      { group: 'Mon espace', items: ['dashboard', 'contributions', 'costs', 'beneficiaries', 'requests'] },
      { group: 'Avantages', items: ['premium'] },
      { group: 'Suivi', items: ['notifications', 'profile'] }
    ],
    diaspora: [
      { group: 'Mon espace', items: ['dashboard', 'send', 'relatives', 'impact'] },
      { group: 'Avantages', items: ['premium'] },
      { group: 'Suivi', items: ['notifications', 'profile'] }
    ],
    admin: [
      { group: 'Pilotage', items: ['dashboard', 'requests', 'payments', 'billing'] },
      { group: 'Gestion', items: ['members', 'contributions', 'providers', 'rules'] },
      { group: 'Transparence', items: ['reports', 'audit', 'transparency', 'notifications', 'profile'] }
    ],
    provider: [
      { group: 'Activité', items: ['dashboard', 'verify', 'requests', 'invoices', 'payments'] },
      { group: 'Compte', items: ['notifications', 'profile'] }
    ]
  };
  var SPACE = { member: 'Membre', diaspora: 'Diaspora', admin: 'Administration', provider: 'Prestataire' };
  var NAV_GROUP_KEYS = {
    'Mon espace': 'nav.group.space', 'Avantages': 'nav.group.benefits', 'Suivi': 'nav.group.tracking',
    'Pilotage': 'nav.group.steering', 'Gestion': 'nav.group.management', 'Transparence': 'nav.group.governance',
    'Activité': 'nav.group.activity', 'Compte': 'nav.group.account'
  };
  function trText(key, fallback) {
    return (IDM.tr && typeof IDM.tr === 'function') ? IDM.tr(key, fallback) : fallback;
  }

  var app = {
    state: { requestFilter: 'all', contribFilter: 'all', memberQuery: '', memberStatus: 'all', auditQuery: '', verifyQuery: '' },
    go: function (route) {
      if (location.hash === '#/' + route) app.render();
      else location.hash = '#/' + route;
    },
    render: render
  };
  IDM.app = app;

  function allowed(route) {
    /* L'espace Administration est réservé aux rôles admin/caisse.
       Les rôles member/diaspora/provider restent strictement hors de ses routes,
       même si un utilisateur tente une URL ou un hash direct. */
    var administrativeRoutes = ['dashboard', 'requests', 'payments', 'billing', 'members', 'contributions', 'providers', 'rules', 'reports', 'audit', 'transparency'];
    if (ctx.user.role === 'member' || ctx.user.role === 'diaspora' || ctx.user.role === 'provider') {
      if (administrativeRoutes.indexOf(route) >= 0) return false;
    }
    if (route === 'transparency') return ctx.user.role === 'admin' || ctx.user.role === 'caisse';
    return (NAV[ctx.user.role] || []).some(function (g) { return g.items.indexOf(route) >= 0; });
  }
  function currentRoute() {
    var r = (location.hash || '').replace(/^#\/?/, '').split('?')[0];
    return r && allowed(r) ? r : 'dashboard';
  }
  function countFor(route) {
    var db = ctx.db;
    if (route === 'requests' && ctx.user.role === 'admin') return db.requests.filter(function (r) { return r.status === 'pending'; }).length;
    if (route === 'requests' && ctx.user.role === 'provider') return db.requests.filter(function (r) { return r.providerId === ctx.provider.id && r.status === 'approved'; }).length;
    if (route === 'payments' && ctx.user.role === 'admin') return db.requests.filter(function (r) { return r.status === 'invoiced'; }).length;
    if (route === 'notifications') return db.notifications.filter(function (n) { return n.userId === ctx.user.id && !n.read; }).length;
    if (route === 'members' && ctx.user.role === 'admin') return db.members.filter(function (m) { return m.status === 'pending'; }).length;
    return 0;
  }
  function renderNav(route) {
    var groups = NAV[ctx.user.role] || [];
    $('#sidebarNav').innerHTML = groups.map(function (g) {
      var groupLabel = trText(NAV_GROUP_KEYS[g.group], g.group);
      return '<p class="nav-label">' + esc(groupLabel) + '</p>' + g.items.map(function (item) {
        var def = (IDM.views[ctx.user.role] || {})[item];
        var count = countFor(item);
        var label = trText(item === 'transparency' ? 'nav.transparencyAi' : 'nav.' + item, def ? def.label : item);
        return '<button type="button" class="nav-item ' + (item === route ? 'active' : '') + '" data-route="' + item + '">' +
          IDM.view.icon(def ? def.icon : 'file') + '<span>' + esc(label) + '</span>' +
          (count ? '<span class="nav-count">' + count + '</span>' : '') + '</button>';
      }).join('');
    }).join('');
    IDM.on('[data-route]', 'click', function () { app.go(this.dataset.route); closeSidebar(); });
  }
  function applyI18n() {
    var i18n = IDM.i18n;
    if (i18n && typeof i18n.apply === 'function') {
      try { i18n.apply(); } catch (e) { /* traduction facultative */ }
    }
  }
  function viewDefs() {
    return IDM.views[ctx.user.role] || (ctx.user.role === 'caisse' ? IDM.views.admin : null) || {};
  }
  function render() {
    ctx = IDM.boot() || ctx;
    var route = currentRoute(), def = viewDefs()[route];
    if (!def || !def.render) { location.hash = '#/dashboard'; return; }
    renderNav(route);
    var spaceLabel = trText('nav.space.' + ctx.user.role, SPACE[ctx.user.role] || 'Espace');
    $('#workspaceName').textContent = spaceLabel;
    $('#crumbSpace').textContent = spaceLabel;
    $('#crumbPage').textContent = trText('nav.' + route, def.label || def.title);
    $('#topName').textContent = ctx.user.name;
    $('#topRole').textContent = ctx.user.role === 'admin' ? 'Administration' : ctx.user.role === 'provider' ? 'Établissement partenaire' : ctx.user.role === 'diaspora' ? 'Contributeur diaspora' : 'Membre MCS';
    $('#topAvatar').textContent = IDM.fmt.initials(ctx.user.name);
    var topLocale = (IDM.i18n && typeof IDM.i18n.getLanguage === 'function' && IDM.i18n.getLanguage() === 'en') ? 'en-GB' : 'fr-FR';
    $('#topDate').textContent = new Date().toLocaleDateString(topLocale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    var unread = ctx.db.notifications.filter(function (n) { return n.userId === ctx.user.id && !n.read; }).length;
    $('#bellCount').textContent = unread; $('#bellCount').style.display = unread ? 'grid' : 'none';
    var view = $('#view');
    view.innerHTML = def.render(ctx);
    if (def.after) def.after(ctx);
    applyI18n();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  function closeSidebar() { $('#sidebar').classList.remove('open'); }

  $('#menuBtn').addEventListener('click', function () { $('#sidebar').classList.toggle('open'); });
  $('#sidebarClose').addEventListener('click', closeSidebar);
  $('#bellBtn').addEventListener('click', function () { app.go('notifications'); closeSidebar(); });
  var assistantBtn = $('#assistantBtn');
  if (assistantBtn) assistantBtn.addEventListener('click', function () {
    if (IDM.assistant && typeof IDM.assistant.open === 'function') IDM.assistant.open();
  });
  $('#logoutBtn').addEventListener('click', function () {
    IDM.ui.confirm('Se déconnecter', 'Voulez-vous quitter votre espace IDIMEPS-Santé ?', function () { IDM.session.logout(); }, { confirmText: 'Se déconnecter' });
  });
  $('#globalSearch').addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    var q = this.value.trim(); if (!q) return;
    if (ctx.user.role === 'admin') { app.state.memberQuery = q; app.go('members'); }
    else if (ctx.user.role === 'provider') { app.state.verifyQuery = q; app.go('verify'); }
    else { IDM.ui.toast('Utilisez les filtres de la page pour affiner votre recherche.', 'info'); }
  });

  window.addEventListener('hashchange', render);

  /* Sélecteur de langue : le module i18n est facultatif et chargé sans dépendance au démarrage. */
  function setupI18n() {
    var select = $('#langSelect');
    if (!select) return;
    var i18n = IDM.i18n;
    if (!i18n || typeof i18n.availableLanguages !== 'function') { select.style.display = 'none'; return; }
    var languages = [];
    try { languages = i18n.availableLanguages() || []; } catch (e) { languages = []; }
    if (!languages.length) { select.style.display = 'none'; return; }
    select.innerHTML = languages.map(function (language) {
      var code = typeof language === 'string' ? language : (language.code || language.id || language.value || language.locale || 'fr');
      var label = typeof language === 'string' ? language : (language.label || language.name || code);
      /* Les langues locales préparées ne sont pas validées : on le signale sans
       * empêcher l'usage (repli automatique vers fr/en). */
      var draft = !!(language && typeof language === 'object' && language.validation === 'unvalidated');
      var title = draft ? ' title="' + esc(IDM.tr('common.unvalidated', 'à valider par un locuteur natif')) + '"' : '';
      return '<option value="' + esc(code) + '"' + title + (draft ? ' data-unvalidated="1"' : '') + '>' + esc(label + (draft ? ' ⚠' : '')) + '</option>';
    }).join('');
    var current = 'fr';
    try { if (typeof i18n.getLanguage === 'function') current = i18n.getLanguage() || current; } catch (e) { /* valeur par défaut */ }
    var wanted = String(current);
    if (Array.prototype.some.call(select.options, function (option) { return option.value === wanted; })) select.value = wanted;

    var externallyBound = false;
    if (typeof i18n.onLanguageChange === 'function') {
      try {
        i18n.onLanguageChange(function () { applyI18n(); render(); });
        externallyBound = true;
      } catch (e) { /* callback non disponible */ }
    }
    select.addEventListener('change', function () {
      var option = select.options[select.selectedIndex];
      if (option && option.getAttribute('data-unvalidated') === '1' && IDM.ui && typeof IDM.ui.toast === 'function') {
        IDM.ui.toast(IDM.tr('common.unvalidated', 'à valider par un locuteur natif') + ' — repli automatique vers fr/en.', 'info');
      }
      if (typeof i18n.setLanguage === 'function') {
        try { i18n.setLanguage(this.value); } catch (e) { /* langue conservée */ }
      }
      if (!externallyBound) { applyI18n(); render(); }
    });
  }
  setupI18n();

  /* L’état MySQL est chargé avant le premier rendu, puis la couche paiement est initialisée. */
  function start() {
    var ready = IDM.store && IDM.store.ready ? IDM.store.ready() : Promise.resolve();
    return ready.catch(function () {}).then(function () {
      if (!IDM.pay) return null;
      return IDM.pay.init()
        .then(function () { return IDM.pay.refreshPremium(ctx.user.id); })
        .catch(function () {});
    }).then(function () { render(); });
  }
  start();
})();
