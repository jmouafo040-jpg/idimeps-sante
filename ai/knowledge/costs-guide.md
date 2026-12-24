# Gestion personnalisée des frais de soins — repères

Ce document décrit la méthode utilisée par le conseiller de frais de soins de
IDIMEPS-Santé. Il est indicatif : aucune règle de couverture, aucune décision de
prise en charge et aucun paiement n’est décidé par ce module.

## 1. Frais de cotisation et de transfert

Les taux sont définis dans `shared/billing.js` et appliqués par le serveur de
paiement, jamais par le navigateur pour une décision métier.

- Cotisation locale : 1,5 % en formule standard, 0,3 % avec Premium.
- Transfert diaspora : 2 % en formule standard, 0,5 % avec Premium.
- Abonnement Premium : 0 % de frais sur l’abonnement lui-même.
- Tarifs Premium : 2 500 FCFA par mois ou 25 000 FCFA par an ; 5 EUR par mois
  ou 50 EUR par an pour la diaspora. La formule annuelle affiche deux mois
  offerts.

Le conseiller compare le volume observé sur les douze derniers mois au coût de
l’abonnement Premium. Une économie n’est proposée que si le gain annuel estimé
dépasse le prix de l’abonnement. Sinon, l’interface indique qu’aucune économie
n’est estimée.

## 2. Budget de soins recommandé

La recommandation part de l’historique local du membre :

- coût des demandes de soins sur six mois, ou à défaut sur douze mois ;
- facture finale lorsqu’elle existe, sinon estimation de la demande ;
- les demandes rejetées sont exclues ;
- un lissage évite d’annualiser sur moins de trois mois d’observation ;
- une marge de sécurité de 10 % est ajoutée ;
- un plancher de 5 000 FCFA par mois est appliqué.

Le budget recommandé est arrondi à 500 FCFA. Il est réparti par type de soin
selon la part observée dans l’historique. En l’absence d’historique, une
répartition par défaut est utilisée : consultation, pharmacie, laboratoire,
hospitalisation.

## 3. Autonomie du solde

L’autonomie correspond au solde du compte d’épargne santé divisé par le coût
moyen mensuel des soins. Une autonomie inférieure à deux mois déclenche une
alerte. Les demandes en cours (en attente, approuvées ou facturées) sont
comparées au solde ; un complément est signalé si elles dépassent le solde.

## 4. Limites et séparation des rôles

- Le conseiller est strictement consultatif : il ne valide aucune demande.
- Il ne déclenche aucun paiement et ne remplace pas la caisse.
- Il ne remplace pas un avis médical et ne commente pas un diagnostic.
- Les explications du modèle local sont ancrées sur les documents indexés.
- En l’absence du modèle local, les recommandations calculées restent
  affichées ; seule l’explication textuelle est indisponible.
- La traçabilité des décisions et des paiements reste gérée par le serveur,
  hors de la portée de ce module.

## 5. Formule et changement de formule

Le passage à Premium est une décision du membre. Le conseiller peut afficher
une économie estimée, mais ne modifie jamais la formule. Toute souscription
passe par le parcours de paiement et reste tracée côté serveur.

## 6. Données utilisées

Le calcul reste local au navigateur : plan, ancienneté, cotisations, solde,
demandes de soins et plafonds. Aucune donnée clinique nominative n’est envoyée
au modèle local. L’explication ne reçoit que des indicateurs numériques et le
type général de soin.
