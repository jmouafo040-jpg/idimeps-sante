/* IDIMEPS-Santé — Utilitaires, session et composants d'interface */
(function () {
  'use strict';
  var IDM = window.IDM = window.IDM || {};
  var store = IDM.store;

  /* ---------- DOM ---------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function on(sel, event, handler, root) {
    $$(sel, root).forEach(function (node) { node.addEventListener(event, handler); });
  }

  /* ---------- Formatage ---------- */
  /* Les libellés passent par IDM.i18n.t() quand le module est présent ;
     les textes français d'origine restent le repli par défaut. */
  function tr(key, fallback, vars) {
    if (!IDM.i18n || typeof IDM.i18n.t !== 'function') return fallback;
    try {
      /* Signature native t(key, vars) ; variante t(key, fallback, vars) tolérée. */
      var value = vars ? IDM.i18n.t(key, vars) : IDM.i18n.t(key);
      if (value != null && value !== key && value !== '') return value;
      value = IDM.i18n.t(key, fallback, vars);
      if (value != null && value !== key && value !== '') return value;
      value = IDM.i18n.t(key);
      if (value != null && value !== key && value !== '') return value;
    } catch (e) { /* repli sur le français */ }
    return fallback;
  }
  function interp(text, vars) {
    return String(text).replace(/\{(\w+)\}/g, function (match, key) {
      return vars && vars[key] != null ? vars[key] : match;
    });
  }
  function locale() {
    var lang = 'fr';
    var i18n = IDM.i18n;
    if (i18n && typeof i18n.getLanguage === 'function') {
      try { lang = i18n.getLanguage() || lang; } catch (e) { /* fr */}
    }
    lang = String(lang).toLowerCase().replace('_', '-');
    if (lang.indexOf('fr') === 0) return 'fr-FR';
    if (lang.indexOf('en') === 0) return 'en-GB';
    return lang;
  }
  function num(n) { return new Intl.NumberFormat(locale()).format(Math.round(Number(n) || 0)); }
  function money(n, currency) {
    var code = (currency || 'FCFA').toUpperCase();
    var v = Number(n) || 0;
    if (code === 'XAF' || code === 'FCFA' || code === 'XOF') return num(Math.round(v)) + ' ' + code;
    return new Intl.NumberFormat(locale(), { maximumFractionDigits: 2 }).format(v) + ' ' + code;
  }
  function compact(n) {
    n = Number(n) || 0;
    var billion = tr('unit.billion', 'Md'), million = tr('unit.million', 'M'), thousand = tr('unit.thousand', 'k');
    if (n >= 1000000000) return (n / 1000000000).toFixed(1).replace('.', ',') + ' ' + billion;
    if (n >= 1000000) return (n / 1000000).toFixed(1).replace('.', ',') + ' ' + million;
    if (n >= 1000) return Math.round(n / 1000) + ' ' + thousand;
    return num(n);
  }
  function date(isoStr, opts) {
    if (!isoStr) return '—';
    var d = new Date(isoStr);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString(locale(), opts || { day: '2-digit', month: 'short', year: 'numeric' });
  }
  function dateTime(isoStr) { return date(isoStr, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  function ago(isoStr) {
    if (!isoStr) return '—';
    var diff = Math.floor((Date.now() - new Date(isoStr).getTime()) / 86400000);
    var months = Math.floor(diff / 30), years = Math.floor(diff / 365);
    if (diff <= 0) return tr('msg.today', "aujourd'hui");
    if (diff === 1) return tr('msg.yesterday', 'hier');
    if (diff < 30) return interp(tr('msg.daysAgo', 'il y a {count} jours', { count: diff, n: diff }), { count: diff, n: diff });
    if (diff < 365) return interp(tr('msg.monthsAgo', 'il y a {count} mois', { count: months, n: months }), { count: months, n: months });
    return interp(tr('msg.yearsAgo', 'il y a {count} an(s)', { count: years, n: years }), { count: years, n: years });
  }
  function initials(name) {
    return String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map(function (p) { return p[0]; }).join('').toUpperCase();
  }
  function statusLabel(status) {
    var fallback = ({ pending: 'En attente', approved: 'Approuvée', invoiced: 'Facturée', paid: 'Payée', rejected: 'Rejetée',
      active: 'Active', completed: 'Effectuée', success: 'Succès', info: 'Information', warning: 'Attention', impact: 'Impact' })[status] || status || '—';
    if (status && IDM.i18n && typeof IDM.i18n.t === 'function') {
      var keys = ['status.' + status, 'status:' + status, String(status)];
      for (var i = 0; i < keys.length; i++) {
        try {
          var value = IDM.i18n.t(keys[i]);
          if (value != null && value !== keys[i] && value !== '') return value;
        } catch (e) { /* libellé français conservé */ }
      }
    }
    return fallback;
  }
  function badge(status) {
    var cls = ({ pending: 'warn', approved: 'info', invoiced: 'purple', paid: 'ok', rejected: 'danger',
      active: 'ok', completed: 'ok', success: 'ok', info: 'info', warning: 'warn', impact: 'purple' })[status] || 'muted';
    return '<span class="badge badge-' + cls + '"><span class="badge-dot"></span>' + esc(statusLabel(status)) + '</span>';
  }

  IDM.fmt = { num: num, money: money, compact: compact, date: date, dateTime: dateTime, ago: ago, initials: initials, statusLabel: statusLabel, badge: badge };
  IDM.$ = $; IDM.$$ = $$; IDM.esc = esc; IDM.on = on; IDM.tr = tr;

  /* ---------- Session / authentification ---------- */
  var session = {
    current: function () { return store.getSession(); },
    user: function () {
      var s = store.getSession();
      if (!s) return null;
      return store.load().users.find(function (u) { return u.id === s.userId; }) || null;
    },
    member: function () {
      var u = session.user();
      if (!u || !u.memberId) return null;
      return store.load().members.find(function (m) { return m.id === u.memberId; }) || null;
    },
    provider: function () {
      var u = session.user();
      if (!u || !u.providerId) return null;
      return store.load().providers.find(function (p) { return p.id === u.providerId; }) || null;
    },
    login: function (email, password) {
      var db = store.load();
      var u = db.users.find(function (x) { return x.email.toLowerCase() === String(email || '').trim().toLowerCase(); });
      if (!u || u.password !== password) return { ok: false, error: 'Identifiants incorrects. Vérifiez votre e-mail et votre mot de passe.' };
      var s = store.setSession({
        userId: u.id, role: u.role, name: u.name, email: u.email,
        memberId: u.memberId || null, providerId: u.providerId || null,
        loginAt: new Date().toISOString()
      });
      return { ok: true, session: s, user: u };
    },
    logout: function () { store.setSession(null); if (location.pathname.indexOf('app.html') >= 0) location.href = 'index.html'; },
    guard: function () {
      var s = store.getSession();
      if (!s) { location.replace('login.html?next=' + encodeURIComponent(location.pathname.split('/').pop() + location.hash)); return false; }
      return true;
    },
    homeFor: function (role) {
      return ({ member: 'app.html#/dashboard', diaspora: 'app.html#/dashboard', admin: 'app.html#/dashboard', provider: 'app.html#/dashboard' })[role] || 'app.html#/dashboard';
    }
  };
  IDM.session = session;

  /* ---------- Journal & notifications ---------- */
  function addAudit(db, actor, action, detail) {
    var uid = store.uid('AUD');
    db.audit.unshift({ id: uid, ref: uid.replace('AUD-', 'AUD-2026-'), actor: actor, action: action, detail: detail, date: new Date().toISOString() });
    if (db.audit.length > 400) db.audit.length = 400;
  }
  function addNotification(db, userId, title, body, type) {
    db.notifications.unshift({ id: store.uid('N'), userId: userId, title: title, body: body, date: new Date().toISOString(), read: false, type: type || 'info' });
    if (db.notifications.length > 500) db.notifications.length = 500;
  }
  IDM.log = { audit: addAudit, notify: addNotification };

  /* ---------- Notifications visuelles ---------- */
  function toast(message, type, title) {
    var host = $('#toastHost');
    if (!host) {
      host = document.createElement('div'); host.id = 'toastHost'; host.className = 'toast-host';
      document.body.appendChild(host);
    }
    var t = document.createElement('div');
    t.className = 'toast toast-' + (type || 'info');
    t.innerHTML = '<div class="toast-icon">' + (type === 'success' ? '✓' : type === 'error' ? '!' : type === 'warning' ? '⚠' : 'i') + '</div>' +
      '<div class="toast-body"><strong>' + esc(title || (type === 'success' ? 'Succès' : type === 'error' ? 'Erreur' : 'Information')) + '</strong><span>' + esc(message) + '</span></div>' +
      '<button class="toast-close" aria-label="Fermer">×</button>';
    host.appendChild(t);
    function close() { t.classList.add('toast-out'); setTimeout(function () { t.remove(); }, 260); }
    t.querySelector('.toast-close').addEventListener('click', close);
    setTimeout(close, 4200);
  }

  function modal(opts) {
    var existing = $('#modalRoot');
    if (existing) existing.remove();
    var root = document.createElement('div');
    root.id = 'modalRoot'; root.className = 'modal-root';
    root.innerHTML = '<div class="modal-backdrop" data-close></div>' +
      '<div class="modal-panel ' + (opts.size === 'wide' ? 'modal-wide' : opts.size === 'small' ? 'modal-small' : '') + '" role="dialog" aria-modal="true" aria-label="' + esc(opts.title || '') + '">' +
        '<div class="modal-head"><div><h3>' + esc(opts.title || '') + '</h3>' + (opts.subtitle ? '<p>' + esc(opts.subtitle) + '</p>' : '') + '</div><button class="icon-btn" data-close aria-label="Fermer">×</button></div>' +
        '<div class="modal-body">' + (opts.content || '') + '</div>' +
        '<div class="modal-foot"><button class="btn btn-ghost" data-close>' + esc(opts.cancelText || 'Annuler') + '</button>' +
          (opts.hideConfirm ? '' : '<button class="btn btn-primary" data-confirm>' + esc(opts.confirmText || 'Valider') + '</button>') + '</div>' +
      '</div>';
    document.body.appendChild(root);
    requestAnimationFrame(function () { root.classList.add('open'); });
    function close() { root.classList.remove('open'); setTimeout(function () { root.remove(); }, 200); }
    $$('[data-close]', root).forEach(function (n) { n.addEventListener('click', close); });
    document.addEventListener('keydown', function handler(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', handler); } });
    var confirmBtn = $('[data-confirm]', root);
    if (confirmBtn) confirmBtn.addEventListener('click', function () {
      if (confirmBtn.disabled) return;
      var result;
      try { result = opts.onConfirm ? opts.onConfirm(root, close) : true; }
      catch (e) { toast((e && e.message) || 'Une erreur est survenue.', 'error', 'Erreur'); return; }
      if (result && typeof result.then === 'function') {
        var label = confirmBtn.textContent;
        confirmBtn.disabled = true; confirmBtn.textContent = 'Traitement…';
        result.then(function (value) {
          confirmBtn.disabled = false; confirmBtn.textContent = label;
          if (value !== false) close();
        }).catch(function (e) {
          confirmBtn.disabled = false; confirmBtn.textContent = label;
          toast((e && e.message) || 'L’opération n’a pas pu être finalisée.', 'error', 'Erreur');
        });
        return;
      }
      if (result !== false) close();
    });
    if (opts.onOpen) opts.onOpen(root, close);
    return { root: root, close: close };
  }

  function confirmBox(title, message, onYes, opts) {
    opts = opts || {};
    return modal({
      title: title, size: 'small', content: '<p class="modal-lead">' + esc(message) + '</p>',
      confirmText: opts.confirmText || 'Confirmer', cancelText: opts.cancelText || 'Annuler',
      onConfirm: function () { onYes(); }
    });
  }

  function empty(icon, title, text) {
    return '<div class="empty-state"><div class="empty-icon">' + (icon || '◌') + '</div><h4>' + esc(title) + '</h4><p>' + esc(text || '') + '</p></div>';
  }

  IDM.ui = { toast: toast, modal: modal, confirm: confirmBox, empty: empty };

  /* ---------- Graphiques SVG ---------- */
  function bars(data, opts) {
    opts = opts || {};
    var w = 640, h = 220, padL = 42, padR = 12, padT = 18, padB = 34;
    var max = Math.max.apply(null, data.map(function (d) { return d.value; }).concat([1]));
    var step = (w - padL - padR) / Math.max(data.length, 1);
    var bw = Math.min(step * 0.55, 42);
    var s = '<svg class="chart-svg" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" role="img" aria-label="Graphique en barres">';
    s += '<defs><linearGradient id="barGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#14b8a6"/><stop offset="100%" stop-color="#0f766e"/></linearGradient></defs>';
    for (var g = 0; g <= 4; g++) {
      var y = padT + (h - padT - padB) * g / 4;
      s += '<line x1="' + padL + '" y1="' + y + '" x2="' + (w - padR) + '" y2="' + y + '" stroke="#e8eef3" stroke-width="1"/>';
      s += '<text x="' + (padL - 8) + '" y="' + (y + 4) + '" text-anchor="end" class="chart-axis">' + IDM.fmt.compact(max * (4 - g) / 4) + '</text>';
    }
    data.forEach(function (d, i) {
      var bh = (h - padT - padB) * (d.value / max);
      var x = padL + step * i + (step - bw) / 2;
      var y = h - padB - bh;
      s += '<rect x="' + x + '" y="' + y + '" width="' + bw + '" height="' + Math.max(bh, 2) + '" rx="6" fill="url(#barGrad)" opacity="' + (d.muted ? .35 : 1) + '"><title>' + esc(d.label) + ' : ' + IDM.fmt.money(d.value) + '</title></rect>';
      s += '<text x="' + (x + bw / 2) + '" y="' + (h - 10) + '" text-anchor="middle" class="chart-axis">' + esc(d.label) + '</text>';
    });
    return s + '</svg>';
  }

  function area(values, labels, opts) {
    opts = opts || {};
    var w = 640, h = 220, padL = 40, padR = 14, padT = 18, padB = 32;
    var max = Math.max.apply(null, values.concat([1])) * 1.15;
    var min = 0;
    var innerW = w - padL - padR, innerH = h - padT - padB;
    var pts = values.map(function (v, i) {
      return [padL + (values.length === 1 ? innerW / 2 : innerW * i / (values.length - 1)), padT + innerH - innerH * (v - min) / (max - min)];
    });
    var line = pts.map(function (p, i) { return (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' ');
    var fillPath = line + ' L' + pts[pts.length - 1][0].toFixed(1) + ' ' + (h - padB) + ' L' + pts[0][0].toFixed(1) + ' ' + (h - padB) + ' Z';
    var s = '<svg class="chart-svg" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" role="img" aria-label="Évolution">';
    s += '<defs><linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#0ea5e9" stop-opacity=".32"/><stop offset="100%" stop-color="#0ea5e9" stop-opacity="0"/></linearGradient></defs>';
    for (var g = 0; g <= 4; g++) {
      var y = padT + innerH * g / 4;
      s += '<line x1="' + padL + '" y1="' + y + '" x2="' + (w - padR) + '" y2="' + y + '" stroke="#e8eef3"/>';
      s += '<text x="' + (padL - 8) + '" y="' + (y + 4) + '" text-anchor="end" class="chart-axis">' + IDM.fmt.compact(max * (4 - g) / 4) + '</text>';
    }
    s += '<path d="' + fillPath + '" fill="url(#areaGrad)"/>';
    s += '<path d="' + line + '" fill="none" stroke="#0284c7" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>';
    pts.forEach(function (p, i) {
      s += '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="3.5" fill="#fff" stroke="#0284c7" stroke-width="2"><title>' + esc(labels[i] || '') + ' : ' + IDM.fmt.money(values[i]) + '</title></circle>';
      s += '<text x="' + p[0].toFixed(1) + '" y="' + (h - 8) + '" text-anchor="middle" class="chart-axis">' + esc(labels[i] || '') + '</text>';
    });
    return s + '</svg>';
  }

  function donut(parts, centerLabel, centerValue) {
    var total = parts.reduce(function (a, p) { return a + p.value; }, 0) || 1;
    var r = 54, c = 2 * Math.PI * r, offset = 0;
    var s = '<div class="donut-wrap"><svg class="donut-svg" viewBox="0 0 140 140" role="img" aria-label="Répartition"><circle cx="70" cy="70" r="' + r + '" fill="none" stroke="#eef3f7" stroke-width="16"/>';
    parts.forEach(function (p) {
      var len = c * p.value / total;
      s += '<circle cx="70" cy="70" r="' + r + '" fill="none" stroke="' + p.color + '" stroke-width="16" stroke-dasharray="' + (len - 3) + ' ' + (c - len + 3) + '" stroke-dashoffset="' + (-offset) + '" transform="rotate(-90 70 70)" stroke-linecap="round"><title>' + esc(p.label) + ' : ' + IDM.fmt.money(p.value) + '</title></circle>';
      offset += len;
    });
    s += '<text x="70" y="66" text-anchor="middle" class="donut-value">' + esc(centerValue || IDM.fmt.compact(total)) + '</text>';
    s += '<text x="70" y="84" text-anchor="middle" class="donut-label">' + esc(centerLabel || 'Total') + '</text></svg>';
    s += '<div class="donut-legend">' + parts.map(function (p) {
      return '<div class="legend-row"><span class="legend-dot" style="background:' + p.color + '"></span><span>' + esc(p.label) + '</span><strong>' + Math.round(p.value / total * 100) + '%</strong></div>';
    }).join('') + '</div></div>';
    return s;
  }

  IDM.chart = { bars: bars, area: area, donut: donut };

  /* ---------- Divers ---------- */
  function downloadCSV(filename, headers, rows) {
    var lines = [headers].concat(rows).map(function (row) {
      return row.map(function (cell) { return '"' + String(cell == null ? '' : cell).replace(/"/g, '""') + '"'; }).join(';');
    });
    var blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a'); a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast('Export CSV généré avec succès.', 'success', 'Export');
  }

  function query(role) {
    var db = store.load();
    return {
      db: db,
      memberById: function (id) { return db.members.find(function (m) { return m.id === id; }); },
      providerById: function (id) { return db.providers.find(function (p) { return p.id === id; }); },
      requestById: function (id) { return db.requests.find(function (r) { return r.id === id; }); },
      userById: function (id) { return db.users.find(function (u) { return u.id === id; }); },
      memberContributions: function (id) { return db.contributions.filter(function (c) { return c.payerId === id || c.receiverMemberId === id; }); },
      memberRequests: function (id) { return db.requests.filter(function (r) { return r.memberId === id; }); },
      notificationsFor: function (userId) { return db.notifications.filter(function (n) { return n.userId === userId; }); },
      role: role
    };
  }
  IDM.query = query;
  IDM.csv = downloadCSV;

  /* ---------- Amorçage commun ---------- */
  IDM.boot = function (options) {
    options = options || {};
    if (options.guard !== false && !session.guard()) return null;
    var user = session.user();
    if (!user) return null;
    if (options.allowedRoles && options.allowedRoles.indexOf(user.role) < 0) {
      location.replace(session.homeFor(user.role));
      return null;
    }
    return { db: store.load(), session: session.current(), user: user, member: session.member(), provider: session.provider() };
  };

  /* ---------- Aides de rendu partagées ---------- */
  var ICONS = {
    home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M9 21v-7h6v7"/>',
    wallet: '<rect x="3" y="6" width="18" height="14" rx="2"/><path d="M3 10h18"/><circle cx="17" cy="15" r="1"/>',
    users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/>',
    heart: '<path d="M12 21s-7.5-4.7-9.3-9.3C1.2 7.6 3.7 4 7.4 4c2 0 3.6 1 4.6 2.5C13 5 14.6 4 16.6 4c3.7 0 6.2 3.6 4.7 7.7C19.5 16.3 12 21 12 21Z"/>',
    send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
    chart: '<path d="M3 3v18h18"/><path d="m7 15 4-5 3 3 5-7"/>',
    check: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
    cash: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/>',
    building: '<path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-5h6v5"/><path d="M9 10h.01M15 10h.01"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>',
    bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21h-4v-.1A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 16.9l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3v-4h.1A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.3-1.9l-.1-.1L7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.5V3h4v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1 2.8 2.8-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.5 1H21v4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    pdf: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 15h8M8 18h5"/>',
    pin: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>'
  };
  function icon(name) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + (ICONS[name] || ICONS.file) + '</svg>'; }
  function pageHead(title, subtitle, actions) {
    return '<div class="page-head"><div><h1>' + esc(title) + '</h1>' + (subtitle ? '<p>' + esc(subtitle) + '</p>' : '') + '</div>' + (actions ? '<div class="page-actions">' + actions + '</div>' : '') + '</div>';
  }
  function stat(label, value, foot, iconName, trend) {
    return '<div class="stat-card"><div class="stat-label">' + esc(label) + '</div><div class="stat-value">' + value + '</div>' +
      '<div class="stat-foot">' + (trend ? '<span class="trend ' + (trend.up ? 'trend-up' : 'trend-down') + '">' + esc(trend.text) + '</span>' : '') + (foot ? '<span>' + esc(foot) + '</span>' : '') + '</div>' +
      (iconName ? '<div class="stat-icon">' + icon(iconName) + '</div>' : '') + '</div>';
  }
  function panel(title, subtitle, body, actions) {
    return '<section class="panel"><div class="panel-head"><div><h3>' + esc(title) + '</h3>' + (subtitle ? '<p>' + esc(subtitle) + '</p>' : '') + '</div>' + (actions || '') + '</div><div class="panel-body">' + body + '</div></section>';
  }
  function activity(ic, cls, title, sub, amount, positive) {
    return '<div class="activity-item"><div class="activity-ic ' + (cls || '') + '">' + ic + '</div><div class="ac-body"><strong>' + esc(title) + '</strong><small>' + esc(sub) + '</small></div>' +
      (amount ? '<div class="ac-amount ' + (positive ? 'pos' : 'neg') + '">' + esc(amount) + '</div>' : '') + '</div>';
  }
  function table(headers, rows, emptyMsg) {
    if (!rows.length) return empty('◌', 'Aucune donnée', emptyMsg || 'Aucun résultat pour cette sélection.');
    return '<div class="table-wrap"><table class="data-table"><thead><tr>' + headers.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>';
  }
  IDM.view = IDM.view || {};
  Object.assign(IDM.view, { icon: icon, pageHead: pageHead, stat: stat, panel: panel, activity: activity, table: table, empty: empty });

  /* Génère les données mensuelles des graphiques */
  function monthly(items, dateField, amountField, months) {
    var out = [], now = new Date();
    for (var i = months - 1; i >= 0; i--) {
      var d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      var label = d.toLocaleDateString(locale(), { month: 'short' }).replace('.', '');
      var total = items.filter(function (x) {
        var xd = new Date(x[dateField]);
        return xd.getMonth() === d.getMonth() && xd.getFullYear() === d.getFullYear();
      }).reduce(function (a, x) { return a + (Number(x[amountField]) || 0); }, 0);
      out.push({ label: label, value: total });
    }
    return out;
  }
  IDM.monthly = monthly;
})();
