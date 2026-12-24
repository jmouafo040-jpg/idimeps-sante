/* IDIMEPS-Santé — Interactions page publique */
(function () {
  'use strict';
  var $ = IDM.$, db = IDM.store.load();

  $('#year').textContent = new Date().getFullYear();

  var toggle = $('#menuToggle'), nav = $('#mobileNav');
  if (toggle && nav) toggle.addEventListener('click', function () { nav.classList.toggle('hidden'); });
  IDM.$$('#mobileNav a').forEach(function (a) { a.addEventListener('click', function () { nav.classList.add('hidden'); }); });

  // Statistiques alimentées par les données de démonstration
  var total = db.contributions.reduce(function (a, c) { return a + c.received; }, 0);
  var paid = db.payments.filter(function (p) { return p.status === 'paid'; }).length;
  var cards = IDM.$$('.stats-grid strong');
  if (cards[0]) cards[0].textContent = IDM.fmt.num(db.members.length * 1040);
  if (cards[1]) cards[1].textContent = IDM.fmt.compact(total * 24);
  if (cards[2]) cards[2].textContent = (paid ? 100 : 0).toFixed(1).replace('.', ',') + ' %';
  if (cards[3]) cards[3].textContent = db.providers.filter(function (p) { return p.status === 'actif'; }).length * 3;

  // Simulation de transfert cohérente avec les règles de la mutuelle
  var rate = db.rules.exchangeRate, feeRate = db.rules.diasporaFees / 100;
  var fee = 100 * feeRate, received = Math.round((100 - fee) * rate);
  var rows = IDM.$$('.transfer-row strong');
  if (rows[1]) rows[1].textContent = fee.toFixed(2).replace('.', ',') + ' EUR';
  if (rows[2]) rows[2].textContent = '1 EUR = ' + IDM.fmt.num(rate) + ' FCFA';
  if (rows[4]) rows[4].textContent = IDM.fmt.money(received);
  var flow = IDM.$$('.transfer-flow div b');
  if (flow[1]) flow[1].textContent = fee.toFixed(2).replace('.', ',') + ' EUR';
  if (flow[2]) flow[2].textContent = IDM.fmt.money(received);
})();
