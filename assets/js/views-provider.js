/* IDIMEPS-Santé — Espace prestataires de santé */
(function () {
  'use strict';
  var IDM = window.IDM;
  IDM.views = IDM.views || {};
  var V = IDM.view, esc = IDM.esc, fmt = IDM.fmt, ui = IDM.ui, log = IDM.log, store = IDM.store;
  var $ = IDM.$, $$ = IDM.$$;

  function openCareRequest(ctx, member, patientId) {
    ui.modal({
      title: 'Nouvelle demande de prise en charge', subtitle: ctx.provider.name + ' · ' + member.matricule, size: 'wide',
      content: '<div class="form-grid">' +
        '<div class="field"><label>Patient / bénéficiaire <span class="req">*</span></label><select class="select" id="vBen">' + member.beneficiaries.map(function (b) { return '<option value="' + esc(b.id) + '" ' + (b.id === patientId ? 'selected' : '') + '>' + esc(b.name) + ' · ' + esc(b.relation) + '</option>'; }).join('') + '</select></div>' +
        '<div class="field"><label>Type de soins</label><select class="select" id="vType"><option>Consultation</option><option>Hospitalisation</option><option>Pharmacie</option><option>Laboratoire</option></select></div>' +
        '<div class="field"><label>Coût estimatif (FCFA)</label><div class="input-group"><input class="input" id="vEstimate" type="number" min="1000" step="500" placeholder="30 000"><span class="addon">FCFA</span></div></div>' +
        '<div class="field"><label>Besoin de crédit-santé</label><select class="select" id="vCredit"><option value="0">Non</option><option value="1">Oui</option></select></div>' +
        '<div class="field col-span-2"><label>Diagnostic / motif <span class="req">*</span></label><input class="input" id="vDiagnosis" placeholder="Ex. Paludisme simple, fracture…"></div>' +
        '<div class="field col-span-2"><label>Documents joints (noms séparés par une virgule)</label><input class="input" id="vDocs" placeholder="Carte de membre, Ordonnance, Compte-rendu…"></div>' +
        '</div><div class="notice notice-info"><span class="notice-icon">i</span><div>Solde actuel du membre : <strong>' + fmt.money(member.wallet) + '</strong>. La demande sera analysée selon les règles de couverture en vigueur.</div></div>',
      confirmText: 'Transmettre la demande',
      onConfirm: function (root, close) {
        var diagnosis = $('#vDiagnosis', root).value.trim();
        if (!diagnosis) { ui.toast('Indiquez le motif de la demande.', 'warning'); return false; }
        var benId = $('#vBen', root).value;
        var ben = member.beneficiaries.find(function (b) { return b.id === benId; });
        var ref = 'PC-' + new Date().getFullYear() + '-' + String(200 + ctx.db.requests.length);
        store.update(function (db) {
          db.requests.unshift({
            id: store.uid('r'), ref: ref, memberId: member.id, patientName: ben ? ben.name : member.name,
            beneficiaryId: benId, providerId: ctx.provider.id, diagnosis: diagnosis,
            careType: $('#vType', root).value, estimate: Number($('#vEstimate', root).value) || 0,
            creditNeed: $('#vCredit', root).value === '1',
            documents: $('#vDocs', root).value.split(',').map(function (s) { return s.trim(); }).filter(Boolean),
            status: 'pending', createdAt: new Date().toISOString(), invoice: null
          });
          log.audit(db, ctx.user.name, 'Demande de prise en charge', ref + ' — ' + member.matricule + ' / ' + diagnosis);
          log.notify(db, 'u4', 'Nouvelle demande', ref + ' déposée par ' + ctx.provider.name + '.', 'warning');
          log.notify(db, 'u6', 'Validation médicale', ref + ' — ' + diagnosis + ' (' + fmt.money(Number($('#vEstimate', root).value) || 0) + ')', 'info');
        });
        close(); ui.toast('Demande transmise à la mutuelle.', 'success'); IDM.app.render();
      }
    });
  }

  var views = {
    dashboard: {
      title: 'Tableau de bord', icon: 'home', label: 'Vue d’ensemble',
      render: function (ctx) {
        var db = ctx.db, pid = ctx.provider.id;
        var reqs = db.requests.filter(function (r) { return r.providerId === pid; });
        var payments = db.payments.filter(function (p) { return p.providerId === pid; });
        var pendingInvoice = reqs.filter(function (r) { return r.status === 'approved' && !r.invoice; });
        var acts = reqs.slice(0, 6).map(function (r) {
          return V.activity('✚', r.status === 'paid' ? '' : r.status === 'rejected' ? 'red' : 'blue',
            r.patientName + ' · ' + r.diagnosis, r.ref + ' · ' + fmt.ago(r.createdAt), '', false);
        }).join('');
        return V.pageHead('Bonjour ' + ctx.provider.name, 'Suivi des prises en charge et des facturations.',
            '<button class="btn btn-primary" data-action="go-verify">' + V.icon('search') + ' Vérifier un patient</button>') +
          '<div class="kpi-grid">' + V.stat('Demandes reçues', reqs.length, 'toutes périodes', 'file') +
            V.stat('En attente de soins', pendingInvoice.length, 'facture à soumettre', 'bell') +
            V.stat('Factures à régler', reqs.filter(function (r) { return r.status === 'invoiced'; }).length, 'transmises à la caisse', 'wallet') +
            V.stat('Montant reçu', fmt.money(payments.reduce(function (a, p) { return a + p.amount; }, 0)), payments.length + ' paiements', 'check') + '</div>' +
          '<div class="panel-grid equal">' + V.panel('Dernières demandes', 'Statut de chaque prise en charge', acts || V.empty('◌', 'Aucune demande', 'Les demandes créées apparaîtront ici.'), '<button class="link-btn" data-action="go-requests">Tout voir →</button>') +
            V.panel('Actions requises', 'Factures à soumettre après soins', reqs.filter(function (r) { return r.status === 'approved'; }).map(function (r) {
              return V.activity('▧', 'amber', r.ref + ' · ' + r.patientName, fmt.money(r.estimate) + ' estimés · ' + fmt.date(r.createdAt), '', false);
            }).join('') || V.empty('✓', 'Aucune action', 'Toutes les factures sont à jour.'), '<button class="link-btn" data-action="go-invoices">Mes factures →</button>') + '</div>' +
          V.panel('À propos de l’espace prestataire', 'Règles de collaboration', '<div class="notice notice-info"><span class="notice-icon">i</span><div>La mutuelle paie directement l’établissement partenaire après validation de la demande et réception de la facture finale. Aucun montant ne doit être remis en espèces au patient, sauf dérogation exceptionnelle encadrée et tracée.</div></div>');
      },
      after: function (ctx) {
        IDM.on('[data-action="go-verify"]', 'click', function () { IDM.app.go('verify'); });
        IDM.on('[data-action="go-requests"]', 'click', function () { IDM.app.go('requests'); });
        IDM.on('[data-action="go-invoices"]', 'click', function () { IDM.app.go('invoices'); });
      }
    },

    verify: {
      title: 'Vérification d’un bénéficiaire', icon: 'search', label: 'Vérifier un patient',
      render: function (ctx) {
        var last = IDM.app.state.verifyQuery || '';
        var result = null;
        if (last.trim()) {
          var q = last.trim().toLowerCase();
          result = ctx.db.members.find(function (m) { return (m.matricule + ' ' + m.phone + ' ' + m.name).toLowerCase().indexOf(q) >= 0; });
        }
        var detail = '';
        if (result) {
          var reqCount = ctx.db.requests.filter(function (r) { return r.memberId === result.id; }).length;
          detail = '<div class="notice notice-ok"><span class="notice-icon">✓</span><div><strong>Membre identifié et actif.</strong> Solde de l’épargne santé : ' + fmt.money(result.wallet) + '. Ce montant est indicatif et peut évoluer avant le paiement.</div></div>' +
            '<div class="mt-3"><label class="form-label">Bénéficiaires couverts</label><div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px">' +
            result.beneficiaries.map(function (b) { return '<div class="ben-card"><div class="avatar avatar-sm" style="background:' + (result.color || '#0f766e') + '">' + fmt.initials(b.name) + '</div><div><strong>' + esc(b.name) + '</strong><small>' + esc(b.relation) + '</small></div><button class="btn btn-primary btn-sm" style="margin-left:auto" data-new-request="' + esc(b.id) + '">Créer</button></div>'; }).join('') + '</div></div>' +
            '<div class="form-grid mt-3"><div class="field"><label>Matricule</label><div class="input" style="background:#f8fbfc">' + esc(result.matricule) + '</div></div><div class="field"><label>Formule / ancienneté</label><div class="input" style="background:#f8fbfc">' + esc(result.plan) + ' · ' + fmt.date(result.joinedAt) + '</div></div><div class="field"><label>Demandes déjà enregistrées</label><div class="input" style="background:#f8fbfc">' + reqCount + '</div></div><div class="field"><label>Statut du dossier</label><div>' + fmt.badge(result.status) + '</div></div></div>';
        } else if (last.trim()) {
          detail = '<div class="notice notice-warn mt-3"><span class="notice-icon">!</span><div>Aucun membre trouvé pour « ' + esc(last) + ' ». Vérifiez le matricule, le numéro de téléphone ou le nom saisi.</div></div>';
        }
        return V.pageHead('Vérifier un bénéficiaire', 'Contrôlez l’identité et la couverture avant de délivrer des soins.',
            V.panel('Recherche', 'Matricule MCS, téléphone ou nom', '<div class="toolbar"><div class="search-box" style="flex:1"><input class="input" id="verifyInput" placeholder="Ex. MCS-2024-0187 ou +237 677 12 45 80" value="' + esc(last) + '"></div><button class="btn btn-primary" id="verifyBtn">Rechercher</button></div>')) +
          (detail ? V.panel('Résultat de la vérification', 'Données de couverture du membre', detail) : V.panel('Comment procéder', 'Trois étapes', '<div class="timeline"><div class="tl-item"><div class="tl-dot">1</div><div class="tl-content"><strong>Saisissez l’identifiant</strong><small>Matricule MCS, numéro de téléphone ou nom du membre.</small></div></div><div class="tl-item"><div class="tl-dot">2</div><div class="tl-content"><strong>Vérifiez le bénéficiaire</strong><small>Identité, statut, solde et personnes couvertes.</small></div></div><div class="tl-item"><div class="tl-dot">3</div><div class="tl-content"><strong>Créez la demande</strong><small>Diagnostic, estimation et documents joints.</small></div></div></div>'));
      },
      after: function (ctx) {
        function search() { IDM.app.state.verifyQuery = $('#verifyInput').value; IDM.app.render(); var el = $('#verifyInput'); if (el) el.focus(); }
        $('#verifyBtn').addEventListener('click', search);
        $('#verifyInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') search(); });
        IDM.on('[data-new-request]', 'click', function () {
          var q = IDM.app.state.verifyQuery || '';
          var m = ctx.db.members.find(function (x) { return (x.matricule + ' ' + x.phone + ' ' + x.name).toLowerCase().indexOf(q.trim().toLowerCase()) >= 0; });
          if (m) openCareRequest(ctx, m, this.dataset.newRequest);
        });
      }
    },

    requests: {
      title: 'Demandes de soins', icon: 'file', label: 'Demandes',
      render: function (ctx) {
        var list = ctx.db.requests.filter(function (r) { return r.providerId === ctx.provider.id; }).sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); });
        var cards = list.map(function (r) {
          return '<div class="request-card"><div class="req-top"><div><div class="req-title">' + esc(r.patientName) + ' · ' + esc(r.careType) + '</div><div class="req-ref">' + esc(r.ref) + ' · ' + esc(r.diagnosis) + '</div></div>' + fmt.badge(r.status) + '</div>' +
            '<div class="req-meta"><div><small>Déposée le</small><strong>' + fmt.date(r.createdAt) + '</strong></div><div><small>Estimation</small><strong>' + fmt.money(r.estimate) + '</strong></div>' +
            (r.authorizationRef ? '<div><small>Autorisation</small><strong>' + esc(r.authorizationRef) + '</strong></div>' : '') + '</div>' +
            (r.decisionNote ? '<div class="notice notice-info mt-2"><span class="notice-icon">i</span><div>' + esc(r.decisionNote) + '</div></div>' : '') +
            '<div class="req-foot"><span class="tiny muted">' + (r.invoice ? 'Facture : ' + fmt.money(r.invoice.amount) : 'Facture finale non soumise') + '</span>' +
            (r.status === 'approved' ? '<button class="btn btn-primary btn-sm" data-invoice="' + r.id + '">Soumettre la facture</button>' : '<button class="btn btn-ghost btn-sm" data-detail="' + r.id + '">Voir le détail</button>') + '</div></div>';
        }).join('');
        return V.pageHead('Demandes de prise en charge', 'Demandes déposées par ' + ctx.provider.name + '.',
            '<button class="btn btn-primary" data-action="go-verify">' + V.icon('plus') + ' Nouvelle demande</button>') +
          V.panel('Suivi des demandes', list.length + ' demande(s)', cards || V.empty('◌', 'Aucune demande', 'Vérifiez un patient pour créer une demande.'));
      },
      after: function (ctx) {
        IDM.on('[data-action="go-verify"]', 'click', function () { IDM.app.go('verify'); });
        IDM.on('[data-invoice]', 'click', function () {
          var r = ctx.db.requests.find(function (x) { return x.id === this.dataset.invoice; }.bind(this));
          if (r && IDM.views.admin._invoiceModal) IDM.views.admin._invoiceModal(ctx, r);
        });
        IDM.on('[data-detail]', 'click', function () {
          var r = ctx.db.requests.find(function (x) { return x.id === this.dataset.detail; }.bind(this)); if (!r) return;
          ui.modal({ title: 'Détail · ' + r.ref, size: 'wide', hideConfirm: true, cancelText: 'Fermer',
            content: '<div class="form-grid"><div class="field"><label>Patient</label><div class="input" style="background:#f8fbfc">' + esc(r.patientName) + '</div></div><div class="field"><label>Statut</label><div>' + fmt.badge(r.status) + '</div></div>' +
              '<div class="field"><label>Diagnostic</label><div class="input" style="background:#f8fbfc">' + esc(r.diagnosis) + '</div></div><div class="field"><label>Estimation</label><div class="input" style="background:#f8fbfc">' + fmt.money(r.estimate) + '</div></div>' +
              '<div class="field col-span-2"><label>Décision de la mutuelle</label><div class="input" style="background:#f8fbfc">' + esc(r.decisionNote || 'En cours d’analyse') + '</div></div></div>' +
              (r.invoice ? '<div class="notice notice-ok"><span class="notice-icon">✓</span><div>Facture finale de ' + fmt.money(r.invoice.amount) + ' transmise le ' + fmt.date(r.invoice.date) + '.</div></div>' : '') });
        });
      }
    },

    invoices: {
      title: 'Factures', icon: 'pdf', label: 'Factures',
      render: function (ctx) {
        var list = ctx.db.requests.filter(function (r) { return r.providerId === ctx.provider.id && r.invoice; }).sort(function (a, b) { return new Date(b.invoice.date) - new Date(a.invoice.date); });
        var rows = list.map(function (r) {
          var pay = ctx.db.payments.find(function (p) { return p.requestId === r.id; });
          return '<tr><td><strong>' + esc(r.ref) + '</strong></td><td>' + esc(r.patientName) + '</td><td>' + fmt.date(r.invoice.date) + '</td><td class="strong">' + fmt.money(r.invoice.amount) + '</td>' +
            '<td>' + (pay ? fmt.badge('paid') + '<div class="tiny muted">' + esc(pay.ref) + '</div>' : fmt.badge('pending')) + '</td>' +
            '<td><div class="row-actions">' + (!pay ? '<button class="btn btn-ghost btn-sm" data-edit="' + r.id + '">Modifier</button>' : '') + '<button class="btn btn-ghost btn-sm" data-view="' + r.id + '">Détail</button></div></td></tr>';
        });
        return V.pageHead('Factures soumises', 'Suivi du règlement par la mutuelle.',
            '<button class="btn btn-ghost" data-action="export">' + V.icon('pdf') + ' Export CSV</button>') +
          V.panel('Historique des facturations', list.length + ' facture(s)', V.table(['Demande', 'Patient', 'Soumise le', 'Montant', 'Règlement', 'Actions'], rows, 'Aucune facture soumise.'));
      },
      after: function (ctx) {
        IDM.on('[data-edit]', 'click', function () {
          var r = ctx.db.requests.find(function (x) { return x.id === this.dataset.edit; }.bind(this));
          if (r && IDM.views.admin._invoiceModal) IDM.views.admin._invoiceModal(ctx, r);
        });
        IDM.on('[data-view]', 'click', function () {
          var r = ctx.db.requests.find(function (x) { return x.id === this.dataset.view; }.bind(this)); if (!r) return;
          ui.modal({ title: 'Facture · ' + r.ref, size: 'wide', hideConfirm: true, cancelText: 'Fermer',
            content: '<div class="receipt"><div class="receipt-head"><div><h3>' + esc(ctx.provider.name) + '</h3><div class="ref">Facture finale · ' + esc(r.ref) + '</div></div>' + fmt.badge(r.status) + '</div>' +
              '<div class="receipt-row"><span>Patient</span><strong>' + esc(r.patientName) + '</strong></div><div class="receipt-row"><span>Date</span><strong>' + fmt.date(r.invoice.date) + '</strong></div>' +
              '<div class="divider"></div>' + r.invoice.items.map(function (it) { return '<div class="receipt-row"><span>' + esc(it.label) + '</span><strong>' + fmt.money(it.amount) + '</strong></div>'; }).join('') +
              '<div class="receipt-total"><span>Total</span><strong>' + fmt.money(r.invoice.amount) + '</strong></div></div>' });
        });
        IDM.on('[data-action="export"]', 'click', function () {
          IDM.csv('factures-idimeps.csv', ['Demande', 'Patient', 'Date', 'Montant FCFA', 'Statut'],
            ctx.db.requests.filter(function (r) { return r.providerId === ctx.provider.id && r.invoice; }).map(function (r) { return [r.ref, r.patientName, fmt.date(r.invoice.date), r.invoice.amount, fmt.statusLabel(r.status)]; }));
        });
      }
    },

    payments: {
      title: 'Paiements reçus', icon: 'cash', label: 'Paiements',
      render: function (ctx) {
        var list = ctx.db.payments.filter(function (p) { return p.providerId === ctx.provider.id; });
        var rows = list.map(function (p) {
          var r = ctx.db.requests.find(function (x) { return x.id === p.requestId; });
          return '<tr><td><strong>' + esc(p.ref) + '</strong><div class="tiny muted">' + fmt.dateTime(p.date) + '</div></td><td>' + esc(r ? r.patientName : '—') + '</td><td>' + esc(p.method) + '</td><td class="strong">' + fmt.money(p.amount) + '</td><td>' + fmt.badge(p.status) + '</td></tr>';
        });
        return V.pageHead('Paiements reçus', 'Décaissements effectués directement par la mutuelle.',
            V.stat('Total reçu', fmt.money(list.reduce(function (a, p) { return a + p.amount; }, 0)), list.length + ' paiements', 'cash')) +
          V.panel('Historique des règlements', 'Virement ou mobile money selon le partenaire', V.table(['Référence', 'Patient', 'Moyen', 'Montant', 'Statut'], rows, 'Aucun paiement reçu.'));
      },
      after: function () {}
    },

    notifications: IDM.views.member ? IDM.views.member.notifications : null,

    profile: {
      title: 'Profil du partenaire', icon: 'settings', label: 'Profil',
      render: function (ctx) {
        var p = ctx.provider;
        return V.pageHead('Profil du partenaire', 'Informations de l’établissement et de l’utilisateur connecté.') +
          '<div class="panel-grid equal">' + V.panel('Établissement', 'Convention de partenariat',
            '<div style="display:flex;gap:14px;align-items:center;margin-bottom:18px"><div class="avatar avatar-lg" style="background:#0369a1">' + V.icon('building').replace('<svg', '<svg style="width:24px;height:24px"') + '</div><div><h3>' + esc(p.name) + '</h3><div class="tiny muted">' + esc(p.type) + ' · ' + esc(p.locality) + '</div>' + fmt.badge(p.status === 'actif' ? 'active' : 'pending') + '</div></div>' +
            '<div class="settings-row"><div><strong>Contact</strong><small>' + esc(p.contact) + '</small></div></div><div class="settings-row"><div><strong>E-mail facturation</strong><small>' + esc(p.email || '—') + '</small></div></div><div class="settings-row"><div><strong>Partenaire depuis</strong><small>' + fmt.date(p.since) + '</small></div></div>') +
            V.panel('Compte utilisateur', 'Accès à l’espace prestataire', '<div class="settings-row"><div><strong>Nom affiché</strong><small>' + esc(ctx.user.name) + '</small></div></div><div class="settings-row"><div><strong>E-mail</strong><small>' + esc(ctx.user.email) + '</small></div></div>' +
              '<div class="settings-row"><div><strong>Paiement direct</strong><small>Obligatoire — aucun espèces au patient</small></div></div><div class="settings-row"><div><strong>Déconnexion</strong><small>Fermer cet espace</small></div><button class="btn btn-danger btn-sm" data-action="logout">Se déconnecter</button></div>') + '</div>';
      },
      after: function () { IDM.on('[data-action="logout"]', 'click', function () { IDM.session.logout(); }); }
    }
  };

  IDM.views.provider = views;
})();
