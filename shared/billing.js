/* IDIMEPS-Santé — Règles tarifaires partagées entre le navigateur et le serveur */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.IDM_BILLING = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var FEES = {
    contribution: { standard: 0.015, premium: 0.003, label: 'Cotisation locale' },
    diaspora: { standard: 0.02, premium: 0.005, label: 'Transfert diaspora' },
    premium: { standard: 0, premium: 0, label: 'Abonnement Premium' }
  };

  var PLANS = [
    {
      id: 'premium-monthly-xaf',
      name: 'Premium mensuel',
      amount: 2500,
      currency: 'XAF',
      days: 30,
      badge: '',
      perks: ['Frais réduits sur chaque opération', 'Rapports d’impact avancés', 'Priorité de traitement des demandes']
    },
    {
      id: 'premium-annual-xaf',
      name: 'Premium annuel',
      amount: 25000,
      currency: 'XAF',
      days: 365,
      badge: '2 mois offerts',
      perks: ['Frais réduits sur chaque opération', 'Rapports d’impact avancés', 'Priorité de traitement des demandes', 'Bénéficiaires supplémentaires']
    },
    {
      id: 'premium-monthly-eur',
      name: 'Premium mensuel Diaspora',
      amount: 5,
      currency: 'EUR',
      days: 30,
      badge: '',
      perks: ['Frais réduits sur les transferts', 'Rapports d’impact avancés', 'Alertes sur l’utilisation des fonds']
    },
    {
      id: 'premium-annual-eur',
      name: 'Premium annuel Diaspora',
      amount: 50,
      currency: 'EUR',
      days: 365,
      badge: '2 mois offerts',
      perks: ['Frais réduits sur les transferts', 'Rapports d’impact avancés', 'Alertes sur l’utilisation des fonds', 'Bénéficiaires supplémentaires']
    }
  ];

  function rateFor(kind, premium) {
    var rule = FEES[kind] || FEES.contribution;
    return premium ? rule.premium : rule.standard;
  }

  function compute(kind, amount, premium) {
    var value = Math.max(0, Number(amount) || 0);
    var rate = rateFor(kind, premium);
    var fee = Math.round(value * rate * 100) / 100;
    var net = Math.round((value - fee) * 100) / 100;
    return { rate: rate, fee: fee, net: net < 0 ? 0 : net, total: value };
  }

  function planById(id) {
    return PLANS.find(function (p) { return p.id === id; }) || null;
  }

  return { FEES: FEES, PLANS: PLANS, rateFor: rateFor, compute: compute, planById: planById };
});
