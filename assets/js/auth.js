/* IDIMEPS-Santé — Connexion et inscription */
(function () {
  'use strict';
  var $ = IDM.$, $$ = IDM.$$, store = IDM.store, esc = IDM.esc;

  var DEMOS = {
    member: { email: 'marie@abiho.cm', password: 'demo1234', hint: 'Membre : <code>marie@abiho.cm</code> / <code>demo1234</code>' },
    diaspora: { email: 'paul@abiho.cm', password: 'demo1234', hint: 'Diaspora : <code>paul@abiho.cm</code> / <code>demo1234</code>' },
    admin: { email: 'admin@abiho.cm', password: 'admin1234', hint: 'Administration : <code>admin@abiho.cm</code> / <code>admin1234</code><br>Caisse : <code>caisse@abiho.cm</code> / <code>caisse1234</code> · Médecin : <code>medecin@abiho.cm</code> / <code>medecin1234</code>' },
    provider: { email: 'hcy@abiho.cm', password: 'prov1234', hint: 'Prestataire : <code>hcy@abiho.cm</code> / <code>prov1234</code>' }
  };

  /* ---------------- CONNEXION ---------------- */
  if ($('#loginForm')) {
    var selectedRole = 'member';
    function applyRole(role) {
      selectedRole = role;
      $$('.role-tab').forEach(function (b) {
        var active = b.dataset.role === role;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      $('#email').value = DEMOS[role].email;
      $('#password').value = DEMOS[role].password;
      $('#demoHint').innerHTML = DEMOS[role].hint;
      hideError();
    }
    $$('.role-tab').forEach(function (b) { b.addEventListener('click', function () { applyRole(b.dataset.role); }); });
    applyRole('member');

    function showError(msg) { $('#authErrorText').textContent = msg; $('#authError').classList.add('show'); }
    function hideError() { $('#authError').classList.remove('show'); }
    function invalid(id, state) {
      var input = $(id), err = $(id + 'Error');
      if (input) input.classList.toggle('invalid', !!state);
      if (err) err.classList.toggle('show', !!state);
    }
    $('#passwordToggle').addEventListener('click', function () {
      var p = $('#password');
      p.type = p.type === 'password' ? 'text' : 'password';
      this.textContent = p.type === 'password' ? '◉' : '◎';
    });
    $('#forgotBtn').addEventListener('click', function () {
      IDM.ui.toast('Utilisez l’un des comptes de démonstration affichés ci-dessous pour accéder à votre espace.', 'info', 'Récupération');
    });
    $('#loginForm').addEventListener('submit', function (e) {
      e.preventDefault(); hideError();
      var email = $('#email').value.trim(), pass = $('#password').value;
      var badEmail = !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
      var badPass = !pass;
      invalid('#email', badEmail); invalid('#password', badPass);
      if (badEmail || badPass) return;

      var btn = $('#submitBtn'); btn.disabled = true; btn.textContent = 'Connexion en cours…';
      setTimeout(function () {
        var res = IDM.session.login(email, pass);
        btn.disabled = false; btn.innerHTML = 'Se connecter <span aria-hidden="true">→</span>';
        if (!res.ok) { showError(res.error); return; }
        var next = new URLSearchParams(location.search).get('next');
        if (next && /^[\w\-.#?=&]+\.html(?:#.*)?$/.test(next)) location.href = next;
        else location.href = IDM.session.homeFor(res.user.role);
      }, 260);
    });
  }

  /* ---------------- INSCRIPTION ---------------- */
  if ($('#registerForm')) {
    var type = 'member';
    $$('.type-card').forEach(function (b) {
      b.addEventListener('click', function () {
        type = b.dataset.type;
        $$('.type-card').forEach(function (x) {
          var on = x === b;
          x.classList.toggle('active', on);
          x.setAttribute('aria-checked', on ? 'true' : 'false');
        });
        if (type === 'diaspora') { $('#plan').value = 'Diaspora'; if ($('#country').value === 'Cameroun') $('#country').value = 'France'; }
        else { $('#plan').value = 'Famille'; if ($('#country').value === 'France') $('#country').value = 'Cameroun'; }
      });
    });

    $('#passwordToggle').addEventListener('click', function () {
      var p = $('#password'); p.type = p.type === 'password' ? 'text' : 'password';
      this.textContent = p.type === 'password' ? '◉' : '◎';
    });
    $('#password').addEventListener('input', function () {
      var v = this.value, score = 0;
      if (v.length >= 8) score++;
      if (/[A-Z]/.test(v) && /[a-z]/.test(v)) score++;
      if (/\d/.test(v)) score++;
      if (/[^A-Za-z0-9]/.test(v)) score++;
      $$('#strength i').forEach(function (bar, i) {
        bar.className = '';
        if (i < score) bar.className = score <= 1 ? 'low' : score <= 2 ? 'mid' : 'on';
      });
    });

    function beneficiaryRow(name, relation, age) {
      var row = document.createElement('div');
      row.className = 'beneficiary-row';
      row.innerHTML = '<input class="input" data-b-name placeholder="Nom et prénom" value="' + esc(name || '') + '">' +
        '<select class="select" data-b-relation><option>Titulaire</option><option>Conjoint(e)</option><option>Enfant</option><option>Parent</option><option>Sœur / Frère</option><option>Autre proche</option></select>' +
        '<input class="input ben-age" type="number" min="0" max="110" data-b-age placeholder="Âge" value="' + esc(age || '') + '">' +
        '<button class="icon-btn" type="button" data-remove title="Retirer">×</button>';
      if (relation) row.querySelector('[data-b-relation]').value = relation;
      row.querySelector('[data-remove]').addEventListener('click', function () {
        if ($$('.beneficiary-row').length === 1) { IDM.ui.toast('Au moins un bénéficiaire est requis.', 'warning'); return; }
        row.remove();
      });
      $('#beneficiaries').appendChild(row);
    }
    beneficiaryRow('', 'Titulaire', '');
    $('#addBeneficiary').addEventListener('click', function () { beneficiaryRow('', 'Enfant', ''); });

    function regError(msg) { $('#regErrorText').textContent = msg; $('#regError').classList.add('show'); }
    function clearErr() { $('#regError').classList.remove('show'); }

    $('#nextStep').addEventListener('click', function () {
      clearErr();
      var fullname = $('#fullname').value.trim(), phone = $('#phone').value.trim();
      var email = $('#email').value.trim(), locality = $('#locality').value.trim();
      var pass = $('#password').value, pass2 = $('#password2').value;
      if (!fullname || !phone || !email || !locality) return regError('Veuillez renseigner tous les champs obligatoires.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return regError('Adresse e-mail invalide.');
      if (pass.length < 8) return regError('Le mot de passe doit contenir au moins 8 caractères.');
      if (pass !== pass2) return regError('Les mots de passe ne correspondent pas.');
      if (store.load().users.some(function (u) { return u.email.toLowerCase() === email.toLowerCase(); })) return regError('Cette adresse e-mail est déjà utilisée.');
      $('#ws1').className = 'ws done'; $('#ws1').querySelector('b').textContent = '✓';
      $('#ws2').className = 'ws active';
      $('#step1').classList.add('hidden'); $('#step2').classList.remove('hidden');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    $('#prevStep').addEventListener('click', function () {
      $('#ws1').className = 'ws active'; $('#ws1').querySelector('b').textContent = '1';
      $('#ws2').className = 'ws'; $('#ws2').querySelector('b').textContent = '2';
      $('#step2').classList.add('hidden'); $('#step1').classList.remove('hidden');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    $('#registerForm').addEventListener('submit', function (e) {
      e.preventDefault(); clearErr();
      if (!$('#terms').checked) return regError('Vous devez accepter les règles de fonctionnement.');
      var rows = $$('.beneficiary-row');
      var beneficiaries = [];
      for (var i = 0; i < rows.length; i++) {
        var name = rows[i].querySelector('[data-b-name]').value.trim();
        if (!name) return regError('Chaque bénéficiaire doit avoir un nom.');
        beneficiaries.push({
          id: store.uid('b'), name: name,
          relation: rows[i].querySelector('[data-b-relation]').value,
          age: Number(rows[i].querySelector('[data-b-age]').value) || 0,
          home: true
        });
      }
      var role = type === 'diaspora' ? 'diaspora' : 'member';
      var name = $('#fullname').value.trim(), email = $('#email').value.trim();
      var btn = $('#finishBtn'); btn.disabled = true; btn.textContent = 'Création en cours…';
      setTimeout(function () {
        store.update(function (db) {
          var mid = store.uid('m');
          var matricule = 'MCS-' + new Date().getFullYear() + '-' + String(4000 + db.members.length * 7);
          var colors = ['#0f766e', '#2563eb', '#7c3aed', '#db2777', '#ea580c', '#0891b2'];
          db.members.push({
            id: mid, matricule: matricule, name: name, phone: $('#phone').value.trim(), email: email,
            locality: $('#locality').value.trim(), country: $('#country').value.trim() || 'Cameroun',
            role: role, status: 'pending', plan: $('#plan').value, joinedAt: new Date().toISOString(),
            wallet: 0, color: colors[db.members.length % colors.length], beneficiaries: beneficiaries
          });
          db.users.push({ id: store.uid('u'), name: name, email: email, password: $('#password').value, role: role, memberId: mid });
          IDM.log.audit(db, name, 'Création de compte', matricule + ' — dossier en attente de validation');
          IDM.log.notify(db, 'u4', 'Nouvelle inscription', name + ' attend la validation de son dossier (' + matricule + ').', 'warning');
          return db;
        });
        var res = IDM.session.login(email, $('#password').value);
        if (res.ok) location.href = 'app.html#/dashboard';
        else { btn.disabled = false; btn.textContent = 'Créer mon compte'; regError('Une erreur est survenue. Réessayez.'); }
      }, 320);
    });
  }
})();
