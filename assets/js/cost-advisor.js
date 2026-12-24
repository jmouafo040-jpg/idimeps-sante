/* IDIMEPS-Santé — conseiller de gestion des frais de soins (IA consultative)
 *
 * Ce module personnalise la gestion des frais d'un membre à partir de ses
 * propres données locales : plan, ancienneté, cotisations, solde, plafonds et
 * historique de soins. Il ne modifie jamais la base, n'écrit jamais dans la
 * chaîne de traçabilité et n'exécute aucun paiement. Le LLM local ne sert qu'à
 * expliquer les recommandations calculées ; la décision reste humaine.
 */
(function () {
  'use strict';
  var IDM = window.IDM = window.IDM || {};
  var DAY = 86400000;

  function num(value) { value = Number(value); return isFinite(value) ? value : 0; }
  function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
  function roundTo(value, step) { step = step || 500; return Math.round(num(value) / step) * step; }
  function monthsSince(isoDate) {
    if (!isoDate) return 0;
    var time = new Date(isoDate).getTime();
    if (!isFinite(time)) return 0;
    return Math.max(0, (Date.now() - time) / DAY / 30.44);
  }
  function language() {
    try {
      if (IDM.i18n && typeof IDM.i18n.getLanguage === 'function') return IDM.i18n.getLanguage() || 'fr';
    } catch (e) { /* repli */ }
    return 'fr';
  }
  function decimal(value, digits) {
    var text = num(value).toFixed(digits == null ? 2 : digits);
    return String(language()).toLowerCase().indexOf('en') === 0 ? text : text.replace('.', ',');
  }
  function pct(rate) { return decimal(num(rate) * 100, 2) + ' %'; }
  function amount(value) {
    if (IDM.fmt && typeof IDM.fmt.num === 'function') return IDM.fmt.num(Math.round(num(value)));
    return String(Math.round(num(value)));
  }
  function sum(list, getter) {
    return (list || []).reduce(function (total, item) { return total + num(getter ? getter(item) : item); }, 0);
  }
  function planning() {
    return (typeof window !== 'undefined' && window.IDM_BILLING) ? window.IDM_BILLING : null;
  }
  function rateFor(kind, premium) {
    var billing = planning();
    if (billing && typeof billing.rateFor === 'function') return num(billing.rateFor(kind, premium));
    return premium ? (kind === 'diaspora' ? 0.005 : 0.003) : (kind === 'diaspora' ? 0.02 : 0.015);
  }
  function premiumAnnualCost(preferEur) {
    var billing = planning();
    var id = preferEur ? 'premium-annual-eur' : 'premium-annual-xaf';
    var plan = billing && typeof billing.planById === 'function' ? billing.planById(id) : null;
    if (plan && num(plan.amount) > 0) {
      return plan.currency === 'EUR' ? num(plan.amount) * exchangeRate() : num(plan.amount);
    }
    return preferEur ? 50 * exchangeRate() : 25000;
  }
  function exchangeRate() {
    var billing = planning();
    var rules = IDM.store && IDM.store.load ? (IDM.store.load().rules || {}) : {};
    return num(rules.exchangeRate) || 656;
  }
  function isPremium(ctx) {
    try {
      if (IDM.pay && typeof IDM.pay.isPremium === 'function') return !!IDM.pay.isPremium(ctx.user && ctx.user.id);
    } catch (e) { /* mode démonstration */ }
    return false;
  }

  /* Regroupe des montants par type de soin sur une fenêtre glissante. */
  function careHistory(requests, months) {
    var cutoff = Date.now() - months * 30.44 * DAY;
    var groups = {}, total = 0, count = 0;
    (requests || []).forEach(function (request) {
      if (request.status === 'rejected') return;
      var when = new Date(request.reviewedAt || request.createdAt || 0).getTime();
      if (!isFinite(when) || when < cutoff) return;
      var amount = request.invoice ? num(request.invoice.amount) : num(request.estimate);
      if (amount <= 0) return;
      var type = String(request.careType || 'Autre');
      groups[type] = (groups[type] || 0) + amount;
      total += amount;
      count += 1;
    });
    return { groups: groups, total: total, count: count };
  }

  function buildAllocation(monthlyBudget, history) {
    var groups = history.groups || {};
    var keys = Object.keys(groups).filter(function (key) { return groups[key] > 0; });
    var shares = {};
    if (keys.length) {
      keys.forEach(function (key) { shares[key] = groups[key] / history.total; });
    } else {
      shares = { Consultation: 0.4, Pharmacie: 0.3, Laboratoire: 0.15, Hospitalisation: 0.15 };
    }
    return Object.keys(shares).map(function (key) {
      return {
        careType: key,
        share: shares[key],
        amount: roundTo(monthlyBudget * shares[key], 100)
      };
    }).sort(function (a, b) { return b.amount - a.amount; });
  }

  function analyze(ctx) {
    ctx = ctx || {};
    var db = ctx.db || (IDM.store && IDM.store.load ? IDM.store.load() : {}) || {};
    var member = ctx.member || {};
    var rules = db.rules || {};
    var premium = isPremium(ctx);
    var diaspora = member.role === 'diaspora';
    var exchange = exchangeRate();

    var contributions = (db.contributions || []).filter(function (c) {
      return c && c.receiverMemberId === member.id;
    }).sort(function (a, b) { return new Date(b.date || 0) - new Date(a.date || 0); });
    var requests = (db.requests || []).filter(function (r) { return r && r.memberId === member.id; });

    var tenureMonths = clamp(monthsSince(member.joinedAt), 0, 600);
    var observeMonths = clamp(tenureMonths || 1, 1, 12);
    /* Lissage : on n'annualise jamais sur moins de trois mois d'observation. */
    var smoothMonths = clamp(Math.max(observeMonths, 3), 3, 12);
    var recent12 = contributions.filter(function (c) {
      var when = new Date(c.date || 0).getTime();
      return isFinite(when) && when > Date.now() - 365 * DAY;
    });
    var recent90 = recent12.filter(function (c) {
      var when = new Date(c.date || 0).getTime();
      return when > Date.now() - 90 * DAY;
    });
    var recent3 = recent12.filter(function (c) {
      var when = new Date(c.date || 0).getTime();
      return when > Date.now() - 92 * DAY;
    });

    var volume12 = sum(recent12, function (c) { return c.received != null ? c.received : c.amount; });
    var volume3 = sum(recent3, function (c) { return c.received != null ? c.received : c.amount; });
    var recordedFeesXaf = sum(recent12, function (c) {
      var fee = num(c.fees);
      return c.currency === 'EUR' ? fee * exchange : fee;
    });
    var billedVolume = volume12 + recordedFeesXaf;
    var volumeObserved = volume12 > 0 ? volume12 * (12 / smoothMonths) : 0;

    var feeKind = diaspora ? 'diaspora' : 'contribution';
    var standardRate = rateFor(feeKind, false);
    var premiumRate = rateFor(feeKind, true);
    /* Taux réellement enregistré s'il existe, sinon taux de la formule active. */
    var effectiveRate = billedVolume > 0 && recordedFeesXaf > 0
      ? recordedFeesXaf / billedVolume
      : (premium ? premiumRate : standardRate);
    var annualSavingGross = volumeObserved * (standardRate - premiumRate);
    var premiumCost = premiumAnnualCost(diaspora);
    var annualSaving = annualSavingGross - (premium ? 0 : premiumCost);
    var paybackMonths = (!premium && annualSaving > 0) ? premiumCost / (annualSavingGross / 12) : 0;

    /* Coût des soins : facture finale si disponible, sinon estimation. */
    var care6 = careHistory(requests, 6);
    var care12 = careHistory(requests, 12);
    var monthlyCare = care6.total > 0 ? care6.total / 6 : (care12.total > 0 ? care12.total / smoothMonths : 0);
    var annualCare = monthlyCare * 12;
    var recommendedMonthly = roundTo(Math.max(5000, monthlyCare * 1.1), 500);
    var currentMonthly = volume3 > 0 ? roundTo(volume3 / 3, 100) : (volume12 > 0 ? roundTo(volume12 / smoothMonths, 100) : 0);
    var budgetGap = Math.max(0, recommendedMonthly - currentMonthly);
    var allocation = buildAllocation(recommendedMonthly, care12.total > 0 ? care12 : care6);

    var wallet = num(member.wallet);
    var runwayMonths = monthlyCare > 0 ? wallet / monthlyCare : (wallet > 0 ? null : 0);
    var pendingRequests = requests.filter(function (r) {
      return ['pending', 'approved', 'invoiced'].indexOf(r.status) >= 0;
    });
    var pendingXaf = sum(pendingRequests, function (r) {
      return r.invoice ? num(r.invoice.amount) : num(r.estimate);
    });
    var coverageGap = Math.max(0, pendingXaf - wallet);

    var recent6 = careHistory(requests, 3);
    var previous3 = (function () {
      var cutoffStart = Date.now() - 6 * 30.44 * DAY;
      var cutoffEnd = Date.now() - 3 * 30.44 * DAY;
      var total = 0;
      requests.forEach(function (r) {
        if (r.status === 'rejected') return;
        var when = new Date(r.reviewedAt || r.createdAt || 0).getTime();
        if (!isFinite(when) || when < cutoffStart || when >= cutoffEnd) return;
        total += r.invoice ? num(r.invoice.amount) : num(r.estimate);
      });
      return total;
    })();
    var trend = (previous3 > 0 && recent6.total > 0) ? clamp(recent6.total / previous3, 0.8, 1.2) : 1;
    var forecast = [];
    for (var i = 1; i <= 3; i++) {
      var d = new Date();
      d.setMonth(d.getMonth() + i);
      forecast.push({
        label: d.toLocaleDateString(String(language()).toLowerCase().indexOf('en') === 0 ? 'en' : 'fr', { month: 'short' }),
        amount: roundTo(monthlyCare * Math.pow(trend, i), 100)
      });
    }

    var topType = allocation.length ? allocation[0].careType : null;
    var concentration = topType && care12.total > 0 && allocation[0].share >= 0.6;

    var recommendations = [];
    function add(code, level, priority, message, vars) {
      recommendations.push({ code: code, level: level, priority: priority, message: message, vars: vars || {} });
    }

    if (!premium && annualSaving > 0 && volumeObserved > 0) {
      add('PREMIUM_SAVING', 'info', 90,
        'Le passage à Premium réduirait vos frais d’environ ' + amount(annualSaving) + ' FCFA par an.',
        { amount: amount(annualSaving), payback: decimal(paybackMonths, 1) });
    }
    if (premium && volumeObserved > 0) {
      add('FEE_ALREADY_OPTIMIZED', 'ok', 40,
        'Votre formule Premium applique déjà le taux de frais réduit.', {});
    }
    if (budgetGap > 0) {
      add('BUDGET_GAP', 'info', 80,
        'Pour couvrir votre historique de soins, visez ' + amount(recommendedMonthly) + ' FCFA par mois, soit ' + amount(budgetGap) + ' FCFA de plus.',
        { recommended: amount(recommendedMonthly), gap: amount(budgetGap) });
    } else if (monthlyCare > 0) {
      add('BUDGET_OK', 'ok', 30,
        'Votre rythme de cotisation couvre le budget de soins recommandé.', {});
    }
    if (runwayMonths !== null && runwayMonths < 2) {
      add('LOW_RUNWAY', 'warn', 95,
        'Votre solde couvre moins de deux mois de soins au rythme actuel : renforcez l’épargne santé.',
        { months: Math.round(runwayMonths * 10) / 10 });
    }
    if (coverageGap > 0) {
      add('PENDING_GAP', 'warn', 92,
        'Les demandes en cours dépassent votre solde de ' + amount(coverageGap) + ' FCFA : un complément est nécessaire.',
        { gap: amount(coverageGap) });
    } else if (pendingXaf > 0) {
      add('PENDING_COVERED', 'ok', 35,
        'Votre solde couvre les demandes de soins en cours.', {});
    }
    if (recent90.length === 0) {
      add('NO_RECENT_CONTRIBUTION', 'info', 70,
        'Aucune cotisation sur les 90 derniers jours : planifiez un versement régulier.', {});
    }
    if (concentration) {
      add('CARE_CONCENTRATION', 'info', 50,
        'Une part importante de vos soins concerne « ' + topType + ' » : ce poste mérite une ligne de budget dédiée.',
        { careType: topType });
    }
    if (tenureMonths > 0 && tenureMonths < (num(rules.waitingDays) / 30.44)) {
      add('NEW_MEMBER_WAITING', 'info', 60,
        'Votre délai de carence n’est pas encore atteint : vérifiez les règles avant une demande.', {});
    }
    if (monthlyCare > 50000) {
      add('HIGH_CARE_COST', 'info', 55,
        'Votre coût moyen de soins est élevé : privilégiez le budget dédié et le suivi des plafonds.',
        { amount: amount(monthlyCare) });
    }
    recommendations.sort(function (a, b) { return b.priority - a.priority; });

    return {
      advisoryOnly: true,
      generatedAt: new Date().toISOString(),
      member: {
        id: member.id || null,
        plan: member.plan || null,
        role: member.role || 'member',
        tenureMonths: Math.round(tenureMonths * 10) / 10,
        beneficiaries: (member.beneficiaries || []).length,
        premium: premium
      },
      fees: {
        kind: feeKind,
        standardRate: standardRate,
        premiumRate: premiumRate,
        effectiveRate: effectiveRate,
        recordedFeesXaf: Math.round(recordedFeesXaf),
        observedVolumeXaf: Math.round(volume12),
        annualVolumeXaf: Math.round(volumeObserved),
        premiumCostXaf: Math.round(premiumCost),
        annualSavingXaf: Math.round(annualSaving),
        paybackMonths: Math.round(paybackMonths * 10) / 10
      },
      budget: {
        monthlyCareXaf: Math.round(monthlyCare),
        annualCareXaf: Math.round(annualCare),
        recommendedMonthlyXaf: recommendedMonthly,
        currentMonthlyXaf: currentMonthly,
        gapXaf: budgetGap
      },
      wallet: {
        balanceXaf: wallet,
        runwayMonths: runwayMonths === null ? null : Math.round(runwayMonths * 10) / 10,
        pendingXaf: Math.round(pendingXaf),
        coverageGapXaf: Math.round(coverageGap)
      },
      allocation: allocation,
      forecast: forecast,
      recommendations: recommendations.slice(0, 7),
      signals: {
        careRequests: requests.length,
        careRequests12m: care12.count,
        recentContributions90d: recent90.length,
        topCareType: topType
      }
    };
  }

  function buildQuestion(analysis, lang) {
    var a = analysis || {};
    var data = [
      'plan=' + String((a.member && a.member.plan) || 'n/a'),
      'anciennete_mois=' + String((a.member && a.member.tenureMonths) || 0),
      'beneficiaires=' + String((a.member && a.member.beneficiaries) || 0),
      'cotisation_mensuelle_xaf=' + String((a.budget && a.budget.currentMonthlyXaf) || 0),
      'cout_soins_mensuel_xaf=' + String((a.budget && a.budget.monthlyCareXaf) || 0),
      'budget_recommande_xaf=' + String((a.budget && a.budget.recommendedMonthlyXaf) || 0),
      'solde_xaf=' + String((a.wallet && a.wallet.balanceXaf) || 0),
      'autonomie_mois=' + String(a.wallet && a.wallet.runwayMonths != null ? a.wallet.runwayMonths : 'n/a'),
      'demandes_en_cours_xaf=' + String((a.wallet && a.wallet.pendingXaf) || 0),
      'economie_premium_an_xaf=' + String((a.fees && a.fees.annualSavingXaf) || 0)
    ].join(' ; ');
    if (String(lang || '').toLowerCase().indexOf('en') === 0) {
      return 'Advisory cost-management summary for a member (' + data + '). Explain how to apply these recommendations to manage healthcare costs. Do not give medical advice, do not authorize any payment, and do not invent rules.';
    }
    return 'Synthèse conseil de gestion des frais de soins d’un membre (' + data + '). Explique comment appliquer ces recommandations pour mieux gérer les frais de soins. Ne donne aucun avis médical, n’autorise aucun paiement et n’invente aucune règle.';
  }

  /* Le LLM peut répondre « information non disponible » ou recracher un
   * tableau de tarifs générique : pour cette question de synthèse personnelle,
   * ces réponses n'expliquent pas les frais du membre. On les écarte et le
   * panneau conserve l'explication déterministe. */
  var NOT_AVAILABLE_RE = /information\s+(non disponible|not available)/i;
  var TABLE_DUMP_RE = /cotisation standard|abonnement premium|badge|frais et formules/i;
  var TOPIC_RE = /budget|solde|autonomie|économ|recommand|mensual/i;
  function isRelevantAnswer(answer) {
    var text = String(answer || '').trim();
    if (text.length < 40) return false;
    if (NOT_AVAILABLE_RE.test(text)) return false;
    if (TABLE_DUMP_RE.test(text)) return false;
    return TOPIC_RE.test(text);
  }
  function explain(analysis, lang) {
    if (!IDM.assistant || typeof IDM.assistant.ask !== 'function') {
      return Promise.resolve({ available: false, answer: '', sources: [] });
    }
    return IDM.assistant.ask(buildQuestion(analysis, lang), lang).then(function (result) {
      var res = result || { available: false, answer: '', sources: [] };
      if (!res.available || !isRelevantAnswer(res.answer)) {
        return { available: false, answer: '', sources: [] };
      }
      return res;
    });
  }

  /* Explication déterministe de secours : utile quand le LLM local n'est pas
   * installé. Elle reformule uniquement les indicateurs déjà calculés. */
  function narrative(analysis, lang) {
    var a = analysis || {};
    var english = String(lang || '').toLowerCase().indexOf('en') === 0;
    var money = function (value) {
      var n = Math.round(num(value));
      if (IDM.fmt && typeof IDM.fmt.money === 'function') return IDM.fmt.money(n);
      return n + ' FCFA';
    };
    var parts = [];
    if (english) {
      parts.push('Your recommended care budget is ' + money(a.budget && a.budget.recommendedMonthlyXaf) + ' per month, compared with ' + money(a.budget && a.budget.currentMonthlyXaf) + ' contributed on average.');
      if (a.wallet && a.wallet.runwayMonths != null) parts.push('Your balance of ' + money(a.wallet.balanceXaf) + ' covers about ' + decimal(a.wallet.runwayMonths, 1) + ' months at the current pace.');
      if (a.budget && a.budget.gapXaf > 0) parts.push('A top-up of ' + money(a.budget.gapXaf) + ' per month would align your contributions with your history.');
      else if (a.budget && a.budget.monthlyCareXaf > 0) parts.push('Your current contribution pace already covers the recommended care budget.');
      if (a.wallet && a.wallet.coverageGapXaf > 0) parts.push('Pending requests exceed your balance by ' + money(a.wallet.coverageGapXaf) + '.');
      if (a.fees && a.fees.annualSavingXaf > 0 && !a.member.premium) parts.push('Premium could save about ' + money(a.fees.annualSavingXaf) + ' per year after subscription.');
      if (a.member && a.member.premium) parts.push('Your Premium plan already applies the reduced fee rate.');
      if (a.allocation && a.allocation.length) parts.push('The main budget items are ' + a.allocation.slice(0, 3).map(function (x) { return x.careType; }).join(', ') + '.');
      parts.push('This analysis is indicative: it does not approve a request, pay a provider or replace medical advice.');
    } else {
      parts.push('Votre budget de soins conseillé est de ' + money(a.budget && a.budget.recommendedMonthlyXaf) + ' par mois, contre ' + money(a.budget && a.budget.currentMonthlyXaf) + ' versés en moyenne.');
      if (a.wallet && a.wallet.runwayMonths != null) parts.push('Votre solde de ' + money(a.wallet.balanceXaf) + ' couvre environ ' + decimal(a.wallet.runwayMonths, 1) + ' mois au rythme actuel.');
      if (a.budget && a.budget.gapXaf > 0) parts.push('Un complément de ' + money(a.budget.gapXaf) + ' par mois alignerait vos cotisations sur votre historique.');
      else if (a.budget && a.budget.monthlyCareXaf > 0) parts.push('Votre rythme de cotisation couvre déjà le budget de soins recommandé.');
      if (a.wallet && a.wallet.coverageGapXaf > 0) parts.push('Les demandes en cours dépassent votre solde de ' + money(a.wallet.coverageGapXaf) + '.');
      if (a.fees && a.fees.annualSavingXaf > 0 && !a.member.premium) parts.push('Premium pourrait économiser environ ' + money(a.fees.annualSavingXaf) + ' par an après abonnement.');
      if (a.member && a.member.premium) parts.push('Votre formule Premium applique déjà le taux de frais réduit.');
      if (a.allocation && a.allocation.length) parts.push('Les principaux postes sont ' + a.allocation.slice(0, 3).map(function (x) { return x.careType; }).join(', ') + '.');
      parts.push('Cette analyse est indicative : elle n’approuve aucune demande, ne paie aucun prestataire et ne remplace pas un avis médical.');
    }
    return parts.join(' ');
  }

  IDM.costAdvisor = {
    analyze: analyze,
    explain: explain,
    narrative: narrative,
    buildQuestion: buildQuestion,
    isRelevantAnswer: isRelevantAnswer,
    pct: pct
  };
})();
