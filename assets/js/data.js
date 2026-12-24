/* IDIMEPS-Santé — Données de démonstration et persistance locale */
(function () {
  'use strict';

  var DB_KEY = 'idimeps_db_v1';
  var SESSION_KEY = 'idimeps_session_v1';

  function uid(prefix) {
    return (prefix || 'ID') + '-' + Math.random().toString(36).slice(2, 8).toUpperCase();
  }

  function iso(daysAgo, hour) {
    var d = new Date();
    d.setDate(d.getDate() - (daysAgo || 0));
    d.setHours(hour == null ? 9 : hour, (daysAgo * 7) % 60, 0, 0);
    return d.toISOString();
  }

  function seed() {
    var providers = [
      { id: 'p1', name: 'Hôpital Central de Yaoundé', type: 'Hôpital', locality: 'Yaoundé', contact: '+237 222 20 45 11', email: 'facturation@hcy.cm', status: 'actif', since: iso(420) },
      { id: 'p2', name: 'Clinique Notre-Dame de la Paix', type: 'Clinique', locality: 'Douala', contact: '+237 233 42 18 09', email: 'compta@cliniquendp.cm', status: 'actif', since: iso(360) },
      { id: 'p3', name: 'Centre de Santé de Mvog-Ada', type: 'Centre de santé', locality: 'Yaoundé', contact: '+237 222 31 07 62', email: 'cs.mvogada@abiho.cm', status: 'actif', since: iso(300) },
      { id: 'p4', name: 'Pharmacie du Marché Central', type: 'Pharmacie', locality: 'Douala', contact: '+237 233 45 22 84', email: 'pharmacie.marche@gmail.com', status: 'actif', since: iso(280) },
      { id: 'p5', name: 'Laboratoire BiosExpert', type: 'Laboratoire', locality: 'Yaoundé', contact: '+237 222 18 90 33', email: 'contact@bioexpert.cm', status: 'actif', since: iso(240) },
      { id: 'p6', name: 'Hôpital Régional de Bafoussam', type: 'Hôpital', locality: 'Bafoussam', contact: '+237 233 44 12 05', email: 'direction@hrbaf.cm', status: 'actif', since: iso(210) },
      { id: 'p7', name: 'Clinique des Nations', type: 'Clinique', locality: 'Garoua', contact: '+237 222 67 44 19', email: 'accueil@cliniquedesnations.cm', status: 'actif', since: iso(150) },
      { id: 'p8', name: 'Pharmacie Espoir de Ngaoundéré', type: 'Pharmacie', locality: 'Ngaoundéré', contact: '+237 222 51 30 77', email: 'espoir.pharma@gmail.com', status: 'en cours', since: iso(40) }
    ];

    var members = [
      { id: 'm1', matricule: 'MCS-2024-0187', name: 'Marie Ngando', phone: '+237 677 12 45 80', email: 'marie.ngando@example.cm', locality: 'Yaoundé', country: 'Cameroun', role: 'member', status: 'active', plan: 'Famille', joinedAt: iso(410), wallet: 287500, color: '#0f766e', beneficiaries: [
        { id: 'b1', name: 'Marie Ngando', relation: 'Titulaire', age: 34, home: true },
        { id: 'b2', name: 'Chantal Ngando', relation: 'Enfant', age: 9, home: true },
        { id: 'b3', name: 'Élise Ngando', relation: 'Enfant', age: 5, home: true }
      ] },
      { id: 'm2', matricule: 'MCS-2024-0221', name: 'Paul Ngando', phone: '+33 6 12 45 78 90', email: 'paul.ngando@example.fr', locality: 'Paris', country: 'France', role: 'diaspora', status: 'active', plan: 'Diaspora', joinedAt: iso(390), wallet: 0, color: '#2563eb', beneficiaries: [
        { id: 'b1', name: 'Marie Ngando', relation: 'Sœur', age: 34, home: true, linkedMember: 'm1' },
        { id: 'b4', name: 'Chantal Ngando', relation: 'Nièce', age: 9, home: true, linkedMember: 'm1' },
        { id: 'b5', name: 'Aminatou Diallo', relation: 'Mère', age: 62, home: true, linkedMember: 'm6' }
      ] },
      { id: 'm3', matricule: 'MCS-2024-0345', name: 'Jean-Baptiste Fouda', phone: '+237 655 20 11 34', email: 'jb.fouda@example.cm', locality: 'Douala', country: 'Cameroun', role: 'member', status: 'active', plan: 'Individuel', joinedAt: iso(330), wallet: 142000, color: '#7c3aed', beneficiaries: [
        { id: 'b6', name: 'Jean-Baptiste Fouda', relation: 'Titulaire', age: 41, home: true }
      ] },
      { id: 'm4', matricule: 'MCS-2025-0008', name: 'Aissatou Abdoulaye', phone: '+237 699 44 08 12', email: 'aissatou.a@example.cm', locality: 'Bafoussam', country: 'Cameroun', role: 'member', status: 'active', plan: 'Famille', joinedAt: iso(290), wallet: 96500, color: '#db2777', beneficiaries: [
        { id: 'b7', name: 'Aissatou Abdoulaye', relation: 'Titulaire', age: 29, home: true },
        { id: 'b8', name: 'Ibrahim Abdoulaye', relation: 'Enfant', age: 4, home: true }
      ] },
      { id: 'm5', matricule: 'MCS-2025-0042', name: 'Claire Mbangue', phone: '+237 670 33 91 05', email: 'claire.mbangue@example.cm', locality: 'Yaoundé', country: 'Cameroun', role: 'member', status: 'pending', plan: 'Individuel', joinedAt: iso(12), wallet: 0, color: '#ea580c', beneficiaries: [
        { id: 'b9', name: 'Claire Mbangue', relation: 'Titulaire', age: 37, home: true }
      ] },
      { id: 'm6', matricule: 'MCS-2023-0112', name: 'Aminatou Diallo', phone: '+237 688 70 22 19', email: 'aminatou.d@example.cm', locality: 'Yaoundé', country: 'Cameroun', role: 'member', status: 'active', plan: 'Famille', joinedAt: iso(520), wallet: 334000, color: '#0891b2', beneficiaries: [
        { id: 'b5', name: 'Aminatou Diallo', relation: 'Titulaire', age: 62, home: true },
        { id: 'b10', name: 'Ousmane Diallo', relation: 'Petit-fils', age: 7, home: true }
      ] },
      { id: 'm7', matricule: 'MCS-2024-0501', name: 'Grâce Tchoumi', phone: '+237 651 28 77 43', email: 'grace.tchoumi@example.cm', locality: 'Douala', country: 'Cameroun', role: 'member', status: 'active', plan: 'Groupe', joinedAt: iso(250), wallet: 78000, color: '#16a34a', beneficiaries: [
        { id: 'b11', name: 'Grâce Tchoumi', relation: 'Titulaire', age: 26, home: true }
      ] },
      { id: 'm8', matricule: 'MCS-2025-0119', name: 'Samuel Ebong', phone: '+237 657 60 14 28', email: 'samuel.ebong@example.cm', locality: 'Garoua', country: 'Cameroun', role: 'member', status: 'active', plan: 'Individuel', joinedAt: iso(190), wallet: 54500, color: '#ca8a04', beneficiaries: [
        { id: 'b12', name: 'Samuel Ebong', relation: 'Titulaire', age: 32, home: true }
      ] },
      { id: 'm9', matricule: 'MCS-2024-0088', name: 'Nadège Kamdem', phone: '+41 79 123 45 67', email: 'nadege.kamdem@example.ch', locality: 'Genève', country: 'Suisse', role: 'diaspora', status: 'active', plan: 'Diaspora', joinedAt: iso(300), wallet: 0, color: '#4f46e5', beneficiaries: [
        { id: 'b13', name: 'Élise Ngando', relation: 'Nièce', age: 5, home: true, linkedMember: 'm1' },
        { id: 'b8', name: 'Ibrahim Abdoulaye', relation: 'Neveu', age: 4, home: true, linkedMember: 'm4' }
      ] },
      { id: 'm10', matricule: 'MCS-2025-0210', name: 'Olivier Mvondo', phone: '+237 690 55 31 26', email: 'olivier.mvondo@example.cm', locality: 'Ngaoundéré', country: 'Cameroun', role: 'member', status: 'active', plan: 'Famille', joinedAt: iso(130), wallet: 118000, color: '#0d9488', beneficiaries: [
        { id: 'b14', name: 'Olivier Mvondo', relation: 'Titulaire', age: 45, home: true }
      ] },
      { id: 'm11', matricule: 'MCS-2025-0255', name: 'Béatrice Nguema', phone: '+33 6 88 20 14 55', email: 'beatrice.nguema@example.fr', locality: 'Lyon', country: 'France', role: 'diaspora', status: 'active', plan: 'Diaspora', joinedAt: iso(95), wallet: 0, color: '#9333ea', beneficiaries: [
        { id: 'b15', name: 'Ousmane Diallo', relation: 'Neveu', age: 7, home: true, linkedMember: 'm6' }
      ] },
      { id: 'm12', matricule: 'MCS-2025-0301', name: 'Daniel Talla', phone: '+237 674 10 90 66', email: 'daniel.talla@example.cm', locality: 'Yaoundé', country: 'Cameroun', role: 'member', status: 'pending', plan: 'Individuel', joinedAt: iso(4), wallet: 0, color: '#64748b', beneficiaries: [
        { id: 'b16', name: 'Daniel Talla', relation: 'Titulaire', age: 39, home: true }
      ] }
    ];

    var users = [
      { id: 'u1', name: 'Marie Ngando', email: 'marie@abiho.cm', password: 'demo1234', role: 'member', memberId: 'm1' },
      { id: 'u2', name: 'Paul Ngando', email: 'paul@abiho.cm', password: 'demo1234', role: 'diaspora', memberId: 'm2' },
      { id: 'u3', name: 'Aminatou Diallo', email: 'aminatou@abiho.cm', password: 'demo1234', role: 'member', memberId: 'm6' },
      { id: 'u4', name: 'Conseil d’administration', email: 'admin@abiho.cm', password: 'admin1234', role: 'admin', memberId: null },
      { id: 'u5', name: 'Caisse de la Mutuelle', email: 'caisse@abiho.cm', password: 'caisse1234', role: 'admin', memberId: null },
      { id: 'u6', name: 'Dr. Éric Mbarga', email: 'medecin@abiho.cm', password: 'medecin1234', role: 'admin', memberId: null },
      { id: 'u7', name: 'Hôpital Central de Yaoundé', email: 'hcy@abiho.cm', password: 'prov1234', role: 'provider', providerId: 'p1' }
    ];

    var methods = ['Mobile Money', 'Carte bancaire', 'Virement bancaire', 'Transfert international', 'Agence ABIHO'];
    var amounts = [5000, 10000, 15000, 20000, 25000, 35000, 50000, 15000];
    var contributions = [];
    for (var i = 0; i < 52; i++) {
      var m = members[i % 10];
      var isDia = m.role === 'diaspora';
      var amt = isDia ? [50, 75, 100, 150, 200][i % 5] : amounts[i % amounts.length];
      var fee = isDia ? Math.round(amt * 0.02 * 100) / 100 : 0;
      var received = amt - fee;
      var ben = m.beneficiaries[i % m.beneficiaries.length];
      var receiver = isDia ? (ben.linkedMember || 'm1') : m.id;
      contributions.push({
        id: 'c' + (i + 1),
        ref: 'COT-' + (2025 + Math.floor(i / 40)) + '-' + String(1200 + i),
        payerId: m.id,
        payerName: m.name,
        beneficiaryId: ben.id,
        beneficiaryName: ben.name,
        receiverMemberId: receiver,
        amount: amt,
        currency: isDia ? 'EUR' : 'XAF',
        fees: fee,
        received: isDia ? received * 656 : received,
        method: isDia ? (i % 2 ? 'Transfert international' : 'Carte bancaire') : methods[i % 3],
        type: isDia ? 'diaspora' : (i % 11 === 0 ? 'don' : 'cotisation'),
        date: iso(i * 3 + (i % 4), 8 + (i % 9)),
        status: 'completed',
        note: isDia ? 'Soutien à la famille' : (i % 11 === 0 ? 'Fonds solidaire' : 'Cotisation mensuelle')
      });
    }

    var requests = [
      { id: 'r1', ref: 'PC-2026-0142', memberId: 'm1', patientName: 'Chantal Ngando', beneficiaryId: 'b2', providerId: 'p1', diagnosis: 'Paludisme simple', careType: 'Consultation', estimate: 38500, creditNeed: false, documents: ['Carte de membre', 'Ordonnance'], status: 'paid', createdAt: iso(26), reviewedAt: iso(25), reviewerId: 'u6', reviewerName: 'Dr. Éric Mbarga', decisionNote: 'Dossier conforme, couverture familiale active.', invoice: { amount: 34200, date: iso(24), items: [{ label: 'Consultation', amount: 8000 }, { label: 'Examens biologiques', amount: 14500 }, { label: 'Médicaments', amount: 11700 }], submittedBy: 'Hôpital Central de Yaoundé' }, authorizationRef: 'AUT-2026-0098' },
      { id: 'r2', ref: 'PC-2026-0158', memberId: 'm6', patientName: 'Ousmane Diallo', beneficiaryId: 'b10', providerId: 'p2', diagnosis: 'Fracture du bras', careType: 'Hospitalisation', estimate: 285000, creditNeed: true, documents: ['Carte de membre', 'Compte-rendu d’urgence'], status: 'invoiced', createdAt: iso(9), reviewedAt: iso(8), reviewerId: 'u6', reviewerName: 'Dr. Éric Mbarga', decisionNote: 'Urgence confirmée, crédit-santé accordé.', invoice: { amount: 241500, date: iso(2), items: [{ label: 'Hospitalisation (3 nuits)', amount: 150000 }, { label: 'Chirurgie', amount: 65000 }, { label: 'Médicaments et pansements', amount: 26500 }], submittedBy: 'Clinique Notre-Dame de la Paix' }, authorizationRef: 'AUT-2026-0158' },
      { id: 'r3', ref: 'PC-2026-0161', memberId: 'm4', patientName: 'Ibrahim Abdoulaye', beneficiaryId: 'b8', providerId: 'p3', diagnosis: 'Infection respiratoire', careType: 'Consultation', estimate: 27500, creditNeed: false, documents: ['Carte de membre'], status: 'pending', createdAt: iso(2), invoice: null },
      { id: 'r4', ref: 'PC-2026-0163', memberId: 'm1', patientName: 'Élise Ngando', beneficiaryId: 'b3', providerId: 'p5', diagnosis: 'Bilan sanguin complet', careType: 'Laboratoire', estimate: 18500, creditNeed: false, documents: ['Ordonnance', 'Carte de membre'], status: 'pending', createdAt: iso(1), invoice: null },
      { id: 'r5', ref: 'PC-2026-0151', memberId: 'm3', patientName: 'Jean-Baptiste Fouda', beneficiaryId: 'b6', providerId: 'p4', diagnosis: 'Hypertension artérielle', careType: 'Pharmacie', estimate: 22000, creditNeed: false, documents: ['Ordonnance'], status: 'paid', createdAt: iso(34), reviewedAt: iso(33), reviewerId: 'u6', reviewerName: 'Dr. Éric Mbarga', decisionNote: 'Traitement chronique couvert.', invoice: { amount: 19800, date: iso(32), items: [{ label: 'Antihypertenseurs', amount: 12400 }, { label: 'Contrôle tension', amount: 7400 }], submittedBy: 'Pharmacie du Marché Central' }, authorizationRef: 'AUT-2026-0111' },
      { id: 'r6', ref: 'PC-2026-0149', memberId: 'm7', patientName: 'Grâce Tchoumi', beneficiaryId: 'b11', providerId: 'p6', diagnosis: 'Gastro-entérite', careType: 'Hospitalisation', estimate: 165000, creditNeed: true, documents: ['Carte de membre', 'Bulletin d’admission'], status: 'rejected', createdAt: iso(38), reviewedAt: iso(37), reviewerId: 'u6', reviewerName: 'Dr. Éric Mbarga', decisionNote: 'Délai de carence non atteint pour ce type de soin.', invoice: null },
      { id: 'r7', ref: 'PC-2026-0155', memberId: 'm10', patientName: 'Olivier Mvondo', beneficiaryId: 'b14', providerId: 'p7', diagnosis: 'Diabète — consultation de suivi', careType: 'Consultation', estimate: 32000, creditNeed: false, documents: ['Carte de membre', 'Ordonnance'], status: 'approved', createdAt: iso(14), reviewedAt: iso(13), reviewerId: 'u6', reviewerName: 'Dr. Éric Mbarga', decisionNote: 'Suivi approuvé dans la limite du plafond.', invoice: null, authorizationRef: 'AUT-2026-0144' },
      { id: 'r8', ref: 'PC-2026-0156', memberId: 'm8', patientName: 'Samuel Ebong', beneficiaryId: 'b12', providerId: 'p8', diagnosis: 'Médicaments divers', careType: 'Pharmacie', estimate: 14500, creditNeed: false, documents: ['Ordonnance'], status: 'pending', createdAt: iso(6), invoice: null },
      { id: 'r9', ref: 'PC-2026-0138', memberId: 'm6', patientName: 'Aminatou Diallo', beneficiaryId: 'b5', providerId: 'p1', diagnosis: 'Cataracte — consultation', careType: 'Consultation', estimate: 45000, creditNeed: false, documents: ['Carte de membre'], status: 'paid', createdAt: iso(62), reviewedAt: iso(61), reviewerId: 'u6', reviewerName: 'Dr. Éric Mbarga', decisionNote: 'Prise en charge validée.', invoice: { amount: 42000, date: iso(59), items: [{ label: 'Consultation spécialisée', amount: 25000 }, { label: 'Examens', amount: 17000 }], submittedBy: 'Hôpital Central de Yaoundé' }, authorizationRef: 'AUT-2026-0081' },
      { id: 'r10', ref: 'PC-2026-0160', memberId: 'm4', patientName: 'Aissatou Abdoulaye', beneficiaryId: 'b7', providerId: 'p2', diagnosis: 'Césarienne programmée', careType: 'Hospitalisation', estimate: 320000, creditNeed: true, documents: ['Carte de membre', 'Compte-rendu médical'], status: 'approved', createdAt: iso(5), reviewedAt: iso(4), reviewerId: 'u6', reviewerName: 'Dr. Éric Mbarga', decisionNote: 'Crédit-santé accordé sous réserve de facturation.', invoice: null, authorizationRef: 'AUT-2026-0156' },
      { id: 'r11', ref: 'PC-2026-0145', memberId: 'm3', patientName: 'Jean-Baptiste Fouda', beneficiaryId: 'b6', providerId: 'p5', diagnosis: 'Numération formule sanguine', careType: 'Laboratoire', estimate: 12000, creditNeed: false, documents: ['Ordonnance'], status: 'paid', createdAt: iso(31), reviewedAt: iso(30), reviewerId: 'u6', reviewerName: 'Dr. Éric Mbarga', decisionNote: 'Examens couverts.', invoice: { amount: 11500, date: iso(29), items: [{ label: 'NFS', amount: 7500 }, { label: 'Prélèvement', amount: 4000 }], submittedBy: 'Laboratoire BiosExpert' }, authorizationRef: 'AUT-2026-0102' },
      { id: 'r12', ref: 'PC-2026-0162', memberId: 'm1', patientName: 'Marie Ngando', beneficiaryId: 'b1', providerId: 'p1', diagnosis: 'Contrôle de routine', careType: 'Consultation', estimate: 18000, creditNeed: false, documents: ['Carte de membre'], status: 'approved', createdAt: iso(3), reviewedAt: iso(3), reviewerId: 'u6', reviewerName: 'Dr. Éric Mbarga', decisionNote: 'Consultation de routine couverte.', invoice: null, authorizationRef: 'AUT-2026-0160' }
    ];

    var payments = [
      { id: 'pay1', ref: 'PAY-2026-0071', requestId: 'r1', providerId: 'p1', amount: 34200, date: iso(23), method: 'Virement bancaire', authorizerId: 'u6', executorId: 'u5', status: 'paid', note: 'Paiement direct à l’établissement.' },
      { id: 'pay2', ref: 'PAY-2026-0072', requestId: 'r5', providerId: 'p4', amount: 19800, date: iso(31), method: 'Mobile Money', authorizerId: 'u6', executorId: 'u5', status: 'paid', note: 'Paiement direct à l’établissement.' },
      { id: 'pay3', ref: 'PAY-2026-0073', requestId: 'r9', providerId: 'p1', amount: 42000, date: iso(58), method: 'Virement bancaire', authorizerId: 'u6', executorId: 'u5', status: 'paid', note: 'Paiement direct à l’établissement.' },
      { id: 'pay4', ref: 'PAY-2026-0074', requestId: 'r11', providerId: 'p5', amount: 11500, date: iso(28), method: 'Mobile Money', authorizerId: 'u6', executorId: 'u5', status: 'paid', note: 'Paiement direct à l’établissement.' }
    ];

    var notifications = [
      { id: 'n1', userId: 'u1', title: 'Compte alimenté', body: 'Paul Ngando a envoyé 65 600 FCFA pour votre épargne santé.', date: iso(1), read: false, type: 'success' },
      { id: 'n2', userId: 'u1', title: 'Prise en charge approuvée', body: 'Votre demande PC-2026-0162 pour Élise Ngando a été validée.', date: iso(3), read: false, type: 'info' },
      { id: 'n3', userId: 'u1', title: 'Paiement effectué', body: '34 200 FCFA ont été versés à l’Hôpital Central de Yaoundé.', date: iso(23), read: true, type: 'success' },
      { id: 'n4', userId: 'u2', title: 'Vos fonds ont servi', body: 'Chantal Ngando a bénéficié de soins pour 34 200 FCFA.', date: iso(23), read: false, type: 'impact' },
      { id: 'n5', userId: 'u2', title: 'Transfert reçu', body: 'Votre contribution de 100 EUR a bien été reçue par la Mutuelle.', date: iso(1), read: true, type: 'success' },
      { id: 'n6', userId: 'u4', title: 'Nouvelles demandes', body: '3 demandes de prise en charge attendent votre validation.', date: iso(1), read: false, type: 'warning' },
      { id: 'n7', userId: 'u7', title: 'Facture en attente de paiement', body: 'La facture de la demande PC-2026-0158 est en cours de traitement.', date: iso(2), read: false, type: 'info' }
    ];

    var audit = [
      { id: 'a1', ref: 'AUD-2026-0401', actor: 'Dr. Éric Mbarga', action: 'Validation de prise en charge', detail: 'PC-2026-0158 — Ousmane Diallo', date: iso(8) },
      { id: 'a2', ref: 'AUD-2026-0400', actor: 'Hôpital Central de Yaoundé', action: 'Dépôt de facture', detail: 'PC-2026-0142 — 34 200 FCFA', date: iso(24) },
      { id: 'a3', ref: 'AUD-2026-0399', actor: 'Caisse de la Mutuelle', action: 'Paiement prestataire', detail: 'PAY-2026-0071 — Hôpital Central de Yaoundé', date: iso(23) },
      { id: 'a4', ref: 'AUD-2026-0398', actor: 'Paul Ngando', action: 'Contribution diaspora', detail: 'COT-2026-1251 — 100 EUR', date: iso(1) },
      { id: 'a5', ref: 'AUD-2026-0397', actor: 'Administrateur ABIHO', action: 'Validation de membre', detail: 'MCS-2024-0187 — Marie Ngando', date: iso(410) },
      { id: 'a6', ref: 'AUD-2026-0396', actor: 'Dr. Éric Mbarga', action: 'Rejet de prise en charge', detail: 'PC-2026-0149 — délai de carence', date: iso(37) }
    ];

    var rules = {
      ceilings: { Consultation: 50000, Hospitalisation: 600000, Pharmacie: 120000, Laboratoire: 50000 },
      waitingDays: 30,
      exclusions: ['Soins esthétiques', 'Chirurgie non médicale', 'Médicaments non prescrits'],
      directPayment: true,
      diasporaFees: 2,
      exchangeRate: 656
    };

    return {
      version: 1,
      createdAt: iso(0),
      organization: { name: 'ABIHO', project: 'IDIMEPS-Santé', currency: 'FCFA' },
      users: users,
      members: members,
      providers: providers,
      contributions: contributions,
      requests: requests,
      payments: payments,
      notifications: notifications,
      audit: audit,
      rules: rules
    };
  }

  /* ---------- Accès aux API (WampServer / serveur de paiement Node) ---------- */
  var DB_API = (function () {
    if (window.IDM_DB_API) return window.IDM_DB_API;
    if (location.protocol === 'file:') return 'http://127.0.0.1/idimeps-sante/api/state.php';
    if (window.IDM_DEPLOY_HOSTED) return location.origin + '/api/db';
    var loopback = ['127.0.0.1', 'localhost', ''].indexOf(location.hostname) >= 0;
    if (String(location.port) === '4173' && loopback) return 'http://127.0.0.1/idimeps-sante/api/state.php';
    var base = location.pathname.replace(/\/[^/]*$/, '').replace(/\/$/, '');
    return location.origin + base + '/api/state.php';
  })();

  var PAY_API_BASE = (function () {
    if (window.IDM_PAY_API_BASE) return String(window.IDM_PAY_API_BASE).replace(/\/$/, '');
    if (String(location.port) === '4173') return '';
    /* Démo statique (GitHub Pages) : jamais de requête HTTP vers 127.0.0.1
     * depuis une page HTTPS (contenu mixte bloqué par le navigateur). */
    if (location && /\.github\.io$/i.test(location.hostname)) return '';
    return 'http://127.0.0.1:4173';
  })();

  function apiUrl(path) { return PAY_API_BASE + path; }

  /* ---------- Persistance : cache local + source de vérité MySQL ---------- */
  function saveLocal(db) {
    try { localStorage.setItem(DB_KEY, JSON.stringify(db)); } catch (e) { /* quota */ }
    return db;
  }

  function normalize(db) {
    if (!db || typeof db !== 'object') db = {};
    ['users', 'members', 'providers', 'contributions', 'requests', 'payments', 'notifications', 'audit'].forEach(function (key) {
      if (!Array.isArray(db[key])) db[key] = [];
    });
    if (!db.rules || typeof db.rules !== 'object' || Array.isArray(db.rules)) {
      db.rules = {
        ceilings: { Consultation: 50000, Hospitalisation: 600000, Pharmacie: 120000, Laboratoire: 50000 },
        waitingDays: 30,
        exclusions: ['Soins esthétiques', 'Chirurgie non médicale', 'Médicaments non prescrits'],
        directPayment: true,
        diasporaFees: 2,
        exchangeRate: 656
      };
    }
    if (!db.version) db.version = 1;
    return db;
  }

  function readLocal() {
    try {
      var raw = localStorage.getItem(DB_KEY);
      if (!raw) return saveLocal(seed());
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.members || !parsed.users) throw new Error('Invalid database');
      return normalize(parsed);
    } catch (e) {
      return saveLocal(seed());
    }
  }

  var remoteReady = false;
  var queued = null;
  var pushTimer = null;
  var pushChain = Promise.resolve();
  var readyResolve = null;
  var readyPromise = new Promise(function (resolve) { readyResolve = resolve; });

  function push(db) {
    if (!window.fetch) return Promise.resolve(false);
    var snapshot = JSON.parse(JSON.stringify(db));
    return fetch(DB_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(snapshot)
    }).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) { return !!(data && data.ok); })
      .catch(function () { return false; });
  }

  function schedulePush(db) {
    if (!remoteReady) { queued = JSON.parse(JSON.stringify(db)); return; }
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(function () {
      var snapshot = queued || db;
      queued = null;
      pushChain = pushChain.then(function () { return push(snapshot); }).catch(function () { return false; });
    }, 350);
  }

  function markReady() {
    remoteReady = true;
    if (readyResolve) readyResolve();
    if (queued) {
      var snapshot = queued;
      queued = null;
      pushChain = pushChain.then(function () { return push(snapshot); }).catch(function () { return false; });
    }
  }

  function startSync() {
    if (!window.fetch) { markReady(); return; }
    fetch(DB_API, { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        var state = data && data.state;
        if (state && Array.isArray(state.users) && state.users.length &&
            Array.isArray(state.members) && state.members.length) {
          saveLocal(normalize(state));
          return true;
        }
        return push(readLocal());
      })
      .catch(function () { /* MySQL indisponible : on garde le cache local */ })
      .then(markReady, markReady);
  }

  function load() { return readLocal(); }

  function save(db) {
    saveLocal(db);
    schedulePush(db);
    return db;
  }

  function update(fn) {
    var db = load();
    var result = fn(db);
    save(db);
    return result === undefined ? db : result;
  }

  function reset() {
    localStorage.removeItem(DB_KEY);
    var db = readLocal();
    save(db);
    return db;
  }

  function getSession() {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch (e) { return null; }
  }
  function setSession(s) {
    if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else localStorage.removeItem(SESSION_KEY);
    return s;
  }

  window.IDM = window.IDM || {};
  window.IDM.store = {
    load: load, save: save, update: update, reset: reset, uid: uid, seed: seed,
    getSession: getSession, setSession: setSession,
    ready: function () { return readyPromise; },
    apiUrl: apiUrl,
    dbApi: DB_API,
    payApiBase: PAY_API_BASE,
    keys: { db: DB_KEY, session: SESSION_KEY }
  };
  window.IDM.apiUrl = apiUrl;
  window.IDM.apiBase = PAY_API_BASE;
  startSync();
})();
