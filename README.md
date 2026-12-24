# IDIMEPS-Santé

Plateforme web de démonstration pour le projet **IDIMEPS-Santé** de l’ABIHO : épargne santé communautaire, soutien de la diaspora, prise en charge des soins et paiement direct des établissements partenaires.

Le projet a été construit à partir du document Word `Plateforme_Digitale_Collecte_Fonds_Mutuelle_Sante.docx`. L’interface est **statique**, sans compilation ni dépendance front-end. Un petit serveur Node.js, également sans dépendance, ajoute une API de paiement réelle (sandbox par défaut) pour Stripe, Flutterwave et les opérations Mobile Money camerounaises.

---

## 1. Lancer le projet

### Option A — interface seule

Ouvrez `index.html` dans un navigateur moderne (Chrome, Edge, Firefox), ou servez le dossier avec :

```bash
python -m http.server 4173
```

Puis ouvrez `http://127.0.0.1:4173/index.html`.

Sans serveur de paiement, l’application utilise automatiquement un **repli sandbox local** : les frais et les abonnements sont simulés dans `localStorage`. Aucun montant réel n’est débité.

### Option B — interface + API de paiement (recommandé)

Node.js 18 ou supérieur est requis. Depuis le dossier `idimeps-sante` :

```bash
npm start
```

Pour redémarrer automatiquement le serveur pendant le développement :

```bash
npm run dev
```

Ouvrez ensuite :

```
http://127.0.0.1:4173/index.html
http://127.0.0.1:4173/api/config
```

Aucune installation de paquets n’est nécessaire. Le serveur sert à la fois les fichiers statiques et les endpoints `/api/*`.

Vérification de la syntaxe de tous les fichiers JavaScript :

```bash
npm run check
```

> Le mode par défaut est `sandbox`. Aucune clé API n’est nécessaire pour tester tous les opérateurs.

### Option C — WampServer + MySQL (configuration locale actuelle)

WampServer fournit PHP/MySQL et sert l’interface ; le serveur Node reste nécessaire pour les endpoints `/api/*` et les redirections de paiement. MySQL est la **source de vérité** : le navigateur synchronise l’état applicatif avec `api/state.php`, tandis que Node y écrit les sessions et abonnements de paiement via le même endpoint, canal `?scope=payments`.

1. Vérifier que les services WAMP sont démarrés (icône WampServer verte). Apache écoute sur le port `80` et MySQL sur `3306`.

2. Exposer le projet dans WAMP par un junction (à exécuter une seule fois, depuis `cmd` en tant qu’utilisateur normal) :

```bat
mklink /J "C:\wamp64\www\idimeps-sante" "C:\Users\LEMO Sarl\Documents\Projet par défaut\idimeps-sante"
```

3. Créer la base et l’utilisateur MySQL avec le schéma fourni :

```powershell
Get-Content api\schema.sql | & "C:\wamp64\bin\mysql\mysql9.1.0\bin\mysql.exe" -u root
```

   Paramètres locaux : base `idimeps_sante`, utilisateur `idimeps_user`, mot de passe `idimeps2026`. Le compte `root` local n’a pas de mot de passe dans cette installation WAMP.

4. Importer les données de démonstration :

```bash
npm run db:seed
```

   Cette commande régénère les membres, cotisations, demandes, prestataires, notifications, règles et journal d’audit. Elle **préserve** les sessions de paiement, abonnements, événements webhook et compteurs, qui appartiennent au serveur de paiement.

5. Démarrer le serveur de paiement dans un second terminal :

```bash
npm start
```

6. Ouvrir les URL utiles :

```
http://127.0.0.1/idimeps-sante/index.html
http://127.0.0.1/idimeps-sante/app.html
http://127.0.0.1/idimeps-sante/api/state.php
http://127.0.0.1/phpmyadmin/
http://127.0.0.1:4173/api/config
```

> Les services WAMP ont été démarrés manuellement dans cet environnement parce que le démarrage du service Windows `wampmysqld64` refusait l’accès. Un redémarrage de Windows peut donc nécessiter de relancer les services depuis WampServer. Les identifiants MySQL ci-dessus sont ceux de la démonstration locale et doivent être changés sur un serveur réel.

---

## 2. Comptes de démonstration

Sélectionnez l’onglet de rôle correspondant sur `login.html`, puis utilisez l’un des comptes ci-dessous.

| Espace | E-mail | Mot de passe | Usage principal |
|---|---|---|---|
| Membre | `marie@abiho.cm` | `demo1234` | Cotiser, déclarer un soin, suivre ses bénéficiaires |
| Diaspora | `paul@abiho.cm` | `demo1234` | Envoyer des fonds, suivre leur impact |
| Administration | `admin@abiho.cm` | `admin1234` | Pilotage, membres, règles, rapports, audit, facturation |
| Caisse | `caisse@abiho.cm` | `caisse1234` | Exécuter les paiements aux prestataires |
| Validation médicale | `medecin@abiho.cm` | `medecin1234` | Analyste / approbation des demandes de soins |
| Prestataire | `hcy@abiho.cm` | `prov1234` | Vérifier un patient, créer une demande, soumettre une facture |

Le formulaire `register.html` permet également de créer un nouveau compte membre ou diaspora en deux étapes.

---

## 3. Fonctionnalités principales

### Espace membre
- Solde d’épargne santé et récapitulatif des cotisations.
- Ajout d’une cotisation avec reçu numérique imprimable.
- Choix du **mode Payant** ou **Premium** avant chaque cotisation, avec aperçu des frais.
- Gestion des bénéficiaires couverts.
- Dépôt et suivi des demandes de prise en charge.
- **Frais de soins** : conseiller IA consultatif qui personnalise le budget de soins à partir de l’historique (cotisations, solde, plafonds, demandes), compare les frais standard/Premium, signale les écarts et propose une répartition mensuelle par type de soin. L’explication textuelle utilise le LLM local et le RAG ; aucune décision, aucun paiement et aucune écriture dans la trace ne sont déclenchés.
- Notifications et profil.

### Espace diaspora
- Envoi d’argent avec devise, frais et taux de conversion affichés avant confirmation.
- Choix du **mode Payant** ou **Premium** avant chaque transfert.
- Affectation au proche choisi ou au fonds solidaire.
- Suivi des proches au pays et de leur solde.
- Rapport d’impact montrant les soins réellement financés.
- Notifications automatiques lorsqu’un envoi finance une prise en charge.

### Abonnement Premium
- Formules mensuelles et annuelles en XAF et en EUR.
- Badge **2 mois offerts** sur les formules annuelles.
- Frais réduits sur les cotisations et transferts.
- Rapports d’impact avancés, alertes diaspora et traitement prioritaire selon la formule.
- Statut vérifié auprès du serveur de paiement lorsqu’il est disponible.

### Espace administration
- Tableau de bord consolidé : flux entrants, décaissements, demandes en attente.
- Analyse des demandes avec contrôles automatiques : ancienneté, régularité, solde, plafonds, exclusions.
- Décision de prise en charge avec motif et autorisation tracés.
- Saisie de la facture finale.
- Exécution du paiement direct à l’établissement partenaire.
- Gestion des membres, cotisations, prestataires et règles de couverture.
- Rapports d’impact, exports CSV et journal d’audit.
- Page **Facturation** : environnement de paiement, opérateurs configurés, sessions, frais collectés et abonnés Premium.

### Espace prestataire
- Vérification d’un bénéficiaire par matricule, téléphone ou nom.
- Création d’une demande de prise en charge pour le patient identifié.
- Suivi des demandes et soumission des factures.
- Suivi des paiements reçus.

---

## 4. Gouvernance intégrée

La plateforme applique deux règles fortes du cahier des charges :

1. **Paiement direct** : les fonds sont versés à l’établissement de santé partenaire, jamais en espèces au patient.
2. **Séparation des rôles** : le compte qui valide une prise en charge ne peut pas exécuter le paiement. Dans la démonstration, le paiement est réservé au compte **Caisse** (`caisse@abiho.cm`).

Chaque action sensible — validation, rejet, facture, paiement, modification des règles, abonnement Premium — est horodatée dans le journal d’audit.

---

## 5. Architecture des paiements

### Modèle commercial

| Opération | Mode Payant | Mode Premium |
|---|---:|---:|
| Cotisation locale | 1,5 % | 0,3 % |
| Transfert diaspora | 2 % | 0,5 % |
| Abonnement Premium | 0 % | 0 % |

Les frais sont déduits du montant saisi : le total affiché reste le montant versé, et le net est le montant crédité à la mutuelle. Les règles sont définies une seule fois dans `shared/billing.js` et utilisées à la fois par le navigateur et par le serveur. Lorsqu’un abonnement Premium est actif, le mode Premium est présélectionné et le mode Payant est désactivé, car le serveur applique automatiquement les frais réduits. Lorsque l’API est disponible, le serveur recalcule et fait autorité sur les frais, le net, le taux et le statut Premium de chaque session.

### Fournisseurs

- **Sandbox IDIMEPS** : simulation complète, toujours disponible.
- **Stripe** : Checkout Sessions via l’API REST. Les montants XAF sont transmis en FCFA.
- **Flutterwave** : API v3 `/payments`, avec retour et webhook.
- **Orange Money**, **MTN Moov Money**, **Camtel CMoney** : adaptateurs HTTP génériques pour le Cameroun.

En sandbox, tous les fournisseurs sont sélectionnables comme simulations, même sans clé. En mode live, un fournisseur n’est activé que si ses variables d’environnement sont renseignées.

### Endpoints

| Endpoint | Rôle |
|---|---|
| `GET /api/health` | Vérification que le serveur de paiement est actif |
| `GET /api/config` | Mode, opérateurs, frais et formules exposés au navigateur |
| `POST /api/checkout` | Création d’une session de paiement côté serveur |
| `GET /api/checkout/:id` | Lecture d’une session |
| `POST /api/checkout/:id/confirm` | Confirmation manuelle, **sandbox uniquement** |
| `POST /api/checkout/:id/cancel` | Annulation d’une session en attente |
| `GET /api/subscriptions` | Liste des abonnements connus du serveur |
| `GET /api/subscriptions/:userId` | Statut et historique Premium d’un utilisateur |
| `GET /api/payments` | Toutes les sessions, la plus récente en premier |
| `POST /api/webhooks/:provider` | Confirmation serveur à serveur des paiements réels |

Les clés secrètes ne sont jamais envoyées au navigateur. Le navigateur reçoit uniquement une URL de checkout et des informations publiques de configuration.

### Données

Avec `IDM_DB_USE_MYSQL=1`, les sessions, abonnements et événements webhook sont conservés dans les tables `payment_sessions`, `subscriptions` et `webhook_events` de `idimeps_sante`. Le serveur Node passe par `GET/POST http://127.0.0.1/idimeps-sante/api/state.php?scope=payments` avec le header `X-IDM-Server-Key`. Les clés `paymentSessions`, `subscriptions`, `webhookEvents` et `paymentCounters` sont protégées : une écriture depuis le navigateur ne peut pas les remplacer.

Le reste de l’état applicatif (membres, cotisations, demandes, règles, audit, etc.) est synchronisé entre `localStorage` (`idimeps_db_v1`) et la table `app_state` via `api/state.php`. Le navigateur garde une copie locale pour rester utilisable hors ligne, mais recharge la version MySQL au démarrage. Le statut Premium est aussi mis en miroir sous `idimeps_premium_v1`.

`server/data/payments.json` ne sert plus que de **repli** si WAMP/MySQL est indisponible. En production, prévoir une base transactionnelle sécurisée, des sauvegardes et un contrôle d’accès serveur.

---

## 6. Configuration (.env)

Copiez le modèle puis modifiez les valeurs nécessaires :

```bash
copy .env.example .env
```

Sur macOS/Linux :

```bash
cp .env.example .env
```

| Variable | Défaut | Description |
|---|---|---|
| `PAYMENT_MODE` | `sandbox` | `sandbox` pour les tests, `live` pour les paiements réels |
| `PORT` | `4173` | Port HTTP du serveur |
| `HOST` | `127.0.0.1` | Adresse d’écoute ; `0.0.0.0` derrière un proxy |
| `PUBLIC_BASE_URL` | `http://127.0.0.1:4173` | URL publique utilisée dans les redirections de paiement |
| `PAYMENT_WEBHOOK_SECRET` | `idimeps-sandbox-webhook` | Secret partagé pour le webhook sandbox et les tests |
| `IDM_DB_USE_MYSQL` | `1` | `1` pour stocker les paiements dans MySQL, sinon repli JSON |
| `IDM_DB_URL` | `http://127.0.0.1/idimeps-sante/api/state.php` | Endpoint PHP utilisé par Node pour lire/écrire les paiements |
| `IDM_DB_KEY` | `idimeps-node-bridge` | Clé du canal Node→PHP (`X-IDM-Server-Key`) |
| `IDM_DB_HOST` | `127.0.0.1` | Hôte MySQL, repris par `api/config.php` côté PHP |
| `IDM_DB_NAME` | `idimeps_sante` | Nom de la base MySQL |
| `IDM_DB_USER` | `idimeps_user` | Utilisateur MySQL applicatif |
| `IDM_DB_PASS` | `idimeps2026` | Mot de passe MySQL local de démonstration |
| `STRIPE_SECRET_KEY` | vide | Clé secrète Stripe, mode live |
| `STRIPE_WEBHOOK_SECRET` | vide | Secret de signature Stripe |
| `FLUTTERWAVE_SECRET_KEY` | vide | Clé secrète Flutterwave, mode live |
| `FLUTTERWAVE_WEBHOOK_SECRET` | vide | Valeur du header `verif-hash` |
| `ORANGE_MONEY_API_URL` | vide | URL de l’API ou de l’agrégateur Orange Money |
| `ORANGE_MONEY_API_KEY` | vide | Clé API Orange Money |
| `ORANGE_MONEY_MERCHANT_ID` | vide | Identifiant marchand Orange Money |
| `MTN_MOMO_API_URL` | vide | URL de l’API ou de l’agrégateur MTN Moov Money |
| `MTN_MOMO_API_KEY` | vide | Clé API MTN |
| `MTN_MOMO_MERCHANT_ID` | vide | Identifiant marchand MTN |
| `CMONEY_API_URL` | vide | URL de l’API ou de l’agrégateur Camtel CMoney |
| `CMONEY_API_KEY` | vide | Clé API CMoney |
| `CMONEY_MERCHANT_ID` | vide | Identifiant marchand CMoney |
| `MOBILE_MONEY_WEBHOOK_SECRET` | vide | Secret partagé pour les trois webhooks Mobile Money |

Le serveur lit `.env` au démarrage. Redémarrez-le après toute modification.

`api/config.php` utilise les valeurs `IDM_DB_*` provenant de l’environnement Apache/PHP, avec les mêmes valeurs par défaut que ci-dessus. Si vous changez la base ou le mot de passe, modifiez aussi l’environnement PHP/Apache. La clé `IDM_DB_KEY` doit rester identique côté Node et côté PHP : avec les valeurs par défaut, aucun réglage Apache supplémentaire n’est nécessaire.

---

## 7. Webhooks

Configurez les URL suivantes chez chaque opérateur :

| Opérateur | URL du webhook | Vérification |
|---|---|---|
| Sandbox | `/api/webhooks/sandbox` | Header `X-Webhook-Secret` = `PAYMENT_WEBHOOK_SECRET` |
| Stripe | `/api/webhooks/stripe` | Signature `Stripe-Signature`, secret `STRIPE_WEBHOOK_SECRET` |
| Flutterwave | `/api/webhooks/flutterwave` | Header `verif-hash` = `FLUTTERWAVE_WEBHOOK_SECRET` |
| Orange Money | `/api/webhooks/orange` | Header `X-Webhook-Secret` = `MOBILE_MONEY_WEBHOOK_SECRET` |
| MTN Moov Money | `/api/webhooks/mtn` | Header `X-Webhook-Secret` = `MOBILE_MONEY_WEBHOOK_SECRET` |
| Camtel CMoney | `/api/webhooks/cmoney` | Header `X-Webhook-Secret` = `MOBILE_MONEY_WEBHOOK_SECRET` |

Événements Stripe pris en charge : `checkout.session.completed` et `checkout.session.expired`. Le corps du webhook sandbox doit contenir au minimum `sessionId`, `status` et éventuellement `ref` :

```json
{ "sessionId": "PS-2026-00004", "status": "paid", "ref": "TEST-123" }
```

Pour Mobile Money, le corps doit contenir `sessionId`, `reference` ou `tx_ref`, ainsi qu’un statut tel que `success`, `successful`, `paid` ou `completed`. La page `/payment/return` sert uniquement à informer l’utilisateur : en live, la confirmation définitive doit venir du webhook.

---

## 8. Passer en mode live

1. Copier `.env.example` vers `.env` et définir `PAYMENT_MODE=live`.
2. Renseigner `PUBLIC_BASE_URL` avec l’URL publique **HTTPS** réelle ; elle est utilisée pour les redirections succès/annulation et le logo Flutterwave.
3. Renseigner uniquement les clés des opérateurs réellement utilisés.
4. Déclarer les webhooks ci-dessus chez les opérateurs avec les mêmes secrets que dans `.env`.
5. Redémarrer le serveur, puis ouvrir la page admin **Facturation** : les opérateurs configurés doivent afficher « Configuré ».
6. Effectuer un paiement de test de faible montant avant toute ouverture aux membres.

Points importants :

- La confirmation manuelle est désactivée en live : elle reste réservée au sandbox.
- Les adaptateurs Mobile Money sont volontairement génériques. Le corps de requête, les champs de réponse et le format du webhook doivent être adaptés à l’API exacte de l’opérateur ou de l’agrégateur choisi dans `server/providers.js`.
- Pour la production, prévoir authentification serveur, base de données transactionnelle, chiffrement, sauvegardes, journal d’audit persistant, limitation de débit, HTTPS et conformité réglementaire.

---

## 9. Structure des fichiers

```text
idimeps-sante/
├── index.html                 Page d’accueil publique
├── login.html                 Connexion par rôle
├── register.html              Inscription en deux étapes
├── app.html                   Espace de travail authentifié
├── .env.example               Modèle de configuration des paiements et de MySQL
├── package.json               Scripts npm start / dev / check / db:seed
├── api/
│   ├── schema.sql             Base, utilisateur et tables MySQL
│   ├── config.php             Paramètres de connexion MySQL
│   ├── app-db.php             Accès PDO et projection relationnelle de app_state
│   └── state.php              API du navigateur et du serveur Node vers MySQL
├── scripts/
│   └── seed-db.js             Import des données de démonstration dans MySQL
├── shared/
│   └── billing.js             Frais et formules partagés navigateur/serveur
├── server/
│   ├── server.js              Serveur statique + API de paiement
│   ├── providers.js           Adaptateurs Stripe, Flutterwave, Mobile Money, sandbox
│   ├── store.js               Persistance des paiements via MySQL, repli JSON
│   └── data/payments.json     Repli local si WAMP/MySQL est indisponible
├── assets/
│   ├── css/
│   │   ├── base.css           Design system, couleurs, composants
│   │   ├── public.css         Page d’accueil
│   │   ├── auth.css           Connexion / inscription
│   │   ├── app.css            Espace de travail
│   │   └── payments.css       Premium, checkout et facturation
│   ├── img/
│   │   └── abiho-logo.jpeg    Logo extrait du document source
│   └── js/
│       ├── data.js            Données initiales et persistance localStorage
│       ├── core.js            Session, formatage, graphiques, modales, audit
│       ├── public.js          Interactions de la page d’accueil
│       ├── auth.js            Connexion et inscription
│       ├── views-member.js    Vues du membre, dont le mode de paiement
│       ├── views-diaspora.js  Vues de la diaspora, dont le mode de paiement
│       ├── views-admin.js     Vues de l’administration
│       ├── views-provider.js  Vues du prestataire
│       ├── views-premium.js   Abonnement Premium et facturation admin
│       ├── payments.js        API client, repli sandbox et checkout
│       ├── decision-support.js Normalisation des réponses /assess (score, explication, sources)
│       ├── assistant.js       Assistant documentaire local (bouton « Assistant IA », endpoint /ask)
│       ├── cost-advisor.js    Conseiller consultatif de gestion des frais de soins (calculs locaux)
│       ├── i18n.dictionaries.js Dictionnaires FR/EN et repli pour les langues locales
│       ├── i18n.js            Application des traductions (data-i18n), sélecteur de langue
│       └── app.js             Navigation, routage et rendu
└── README.md
```

---

## 10. Données et réinitialisation

Le navigateur garde un cache dans `localStorage` :

- `idimeps_db_v1` : copie locale de l’état applicatif MySQL.
- `idimeps_session_v1` : session connectée.
- `idimeps_pay_sessions_v1` : sessions du repli local, utilisées seulement si MySQL est indisponible.
- `idimeps_premium_v1` : miroir local du statut Premium.

Pour purger uniquement le cache du navigateur :

```js
IDM.session.logout();
IDM.store.reset();
localStorage.removeItem('idimeps_pay_sessions_v1');
localStorage.removeItem('idimeps_premium_v1');
location.href = 'index.html';
```

La source de vérité reste MySQL. Pour réimporter les données de démonstration applicatives, exécutez `npm run db:seed` pendant que WAMP et le serveur Node sont actifs, puis rechargez la page. Les sessions de paiement et abonnements existants sont préservés par l’import.

Pour repartir également des paiements de démonstration initiaux, supprimez les lignes de `payment_sessions`, `subscriptions` et `webhook_events` dans phpMyAdmin, réimportez `server/data/payments.json` si nécessaire, puis remettez `paymentCounters.session` à `10` dans `app_state`. Le fichier `server/data/payments.json` ne sert que de repli ; le supprimer n’efface pas MySQL.

---

## 11. Avertissement

Il s’agit d’une **maquette fonctionnelle de démonstration**. Elle n’effectue aucun paiement réel tant que `PAYMENT_MODE` vaut `sandbox`, ne stocke aucune donnée médicale réelle et ne doit pas être utilisée en production sans authentification serveur, chiffrement, sauvegardes, contrôle des accès et conformité réglementaire adaptés.

---

## 12. Commandes utiles (référence rapide)

Toutes les commandes s’exécutent depuis le dossier `idimeps-sante`. Aucune installation de paquets npm n’est nécessaire pour le serveur de paiement ; les scripts Python nécessitent un environnement Python avec PyTorch et Transformers.

| Commande | Rôle |
|---|---|
| `npm run check` | Vérification de la syntaxe de tous les fichiers JavaScript (commande `check` du `package.json`, parfois notée « npm check »). |
| `npm run db:seed` | Réimport des données de démonstration dans MySQL ; préserve les sessions de paiement, abonnements et webhooks. |
| `npm run ai:download` | Téléchargement direct du LLM Qwen par plages de 8 Mo (Node `https.request`, DNS public), reprise des chunks manquants et vérification SHA-256. |
| `npm run ai:install` | Vérifie les empreintes puis copie les artefacts validés dans `ai/models/llm/`. |
| `node server/server.js` | Serveur statique + API de paiement sur le port `4173` (équivalent de `npm start`). |
| `node scripts/model-downloader.js` | Proxy local de téléchargement des artefacts IA sur le port `4175`. |
| `python ai/train.py` | Entraînement / ajustement local du modèle de classification NLI à partir des données annotées. |
| `python ai/build_rag_index.py` | Génère l’index documentaire local `ai/knowledge/rag-index.json` utilisé comme artefact d’audit du RAG. |
| `python ai/serve.py` | Serveur d’inférence IA local sur le port `4176` (`/assess` et `/ask`). |

> `npm start` et `node server/server.js` sont équivalents. Le proxy de téléchargement (`4175`) et le serveur IA (`4176`) sont des processus distincts : ils doivent être lancés dans leurs propres terminaux.

---

## 13. Ports et services

| Port | Service | Démarrage | Remarques |
|---:|---|---|---|
| `80` | Apache / WampServer | WampServer | Sert l’interface et `api/state.php`, ainsi que phpMyAdmin. |
| `3306` | MySQL | WampServer | **Source de vérité** : base `idimeps_sante`. |
| `4173` | API de paiement Node | `node server/server.js` | Fichiers statiques et endpoints `/api/*` ; utilisé aussi sans WAMP. |
| `4175` | Proxy de téléchargement IA | `node scripts/model-downloader.js` | Reçoit les artefacts (roues Python, MiniLM, Qwen) par morceaux et les écrit dans `ai/models/downloads/`. Port modifiable via `IDM_DOWNLOAD_PORT`. |
| `4176` | Serveur d’inférence IA | `python ai/serve.py` | Endpoints `POST /assess` et `POST /ask`, appelés uniquement en local par l’interface. |

Les services ne sont pas supervisés : voir le paragraphe « Redémarrage manuel » ci-dessous.

---

## 14. Modèle IA local (aide à la décision)

### Modèle et artefacts

La brique IA utilise le modèle multilingue **`MoritzLaurer/multilingual-MiniLMv2-L6-mnli-xnli`** (classification NLI / inférence en zéro-shot). Il couvre le français et l’anglais ; ses tokenizers n’ont pas été entraînés sur `bam`, `bum`, `bbj` ni `nnh`, donc aucune sortie fiable n’est revendiquée pour ces langues. Les fichiers téléchargés sont conservés dans `ai/models/downloads/` avec le préfixe `minilm-` (`minilm-config.json`, `minilm-model.safetensors`, `minilm-tokenizer.json`, `minilm-tokenizer_config.json`, `minilm-sentencepiece.bpe.model`) afin de fonctionner hors ligne. `ai/models/base/` contient les mêmes fichiers sous les noms canoniques attendus par Transformers. L’empreinte SHA-256 vérifiée de `minilm-model.safetensors` est `91b323ccf247ec1e3b5925d566230bae7c52de8147e6062b42e250089a3fc80b`.

### Téléchargement et proxy local

L’environnement de développement n’a pas d’accès Internet depuis le shell. Le script `node scripts/model-downloader.js` démarre donc un **proxy local** sur `http://127.0.0.1:4175` : le navigateur récupère les fichiers distants (CORS autorisé) puis les écrit sur le disque par morceaux via les endpoints `/init`, `/chunk`, `/status` et `/progress`. Les fichiers sont déposés dans `ai/models/downloads/` ; aucun téléchargement direct depuis Node n’est requis.

### Entraînement

Le script `python ai/train.py` prépare les exemples annotés locaux, ajuste le modèle et écrit le résultat dans `ai/models/advisory/`. Il s’agit d’un entraînement d’aide à la décision (classification de demandes / détection de cas similaires), et non d’un entraînement sur des données médicales réelles.

**État final de l’installation locale :** les 26 roues Python ont été téléchargées puis validées individuellement (`zipfile.testzip()` → `None`) avant installation hors ligne. `accelerate` est requis par `transformers.Trainer` et figure désormais dans `ai/requirements.txt`. Le jeu `ai/data/train.jsonl` contient 60 exemples NLI dont 19 lignes `DRAFT` ; `--skip-unvalidated` conserve 41 exemples (`fr=23`, `en=18`, 9 codes motif) et n’utilise aucun texte de langue locale non validé. Le fine-tuning a été exécuté avec `--epochs 2 --batch-size 8` (37 entraînement / 4 évaluation). Le modèle résultant est chargé depuis `ai/models/advisory/` : `GET http://127.0.0.1:4176/health` répond `mode: "trained-classifier"`, `trained: true`, avec `draft: true` tant que les règles et traductions n’ont pas été revues par des experts humains.

Les dépendances Python sont installées hors ligne depuis les roues téléchargées via le proxy :

```
mkdir ai\wheels
copy ai\models\downloads\*.whl ai\wheels\
python -m pip install --no-index --find-links=ai\wheels -r ai\requirements.txt
python ai\train.py --skip-unvalidated --epochs 2 --batch-size 8
```

L’option `--skip-unvalidated` exclut les lignes `DRAFT` de langues locales : aucun texte inventé n’est utilisé comme donnée d’entraînement. La liste exacte des URL de roues est conservée dans `scripts/wheel-manifest.json`. Le jeu de données peut être validé sans dépendance avec `python ai/train.py --check-data`. Après chaque téléchargement, vérifier l’intégrité des archives (ZIP valide) avant l’installation : un fichier préalloué à la bonne taille peut être vide ou tronqué.

### Serveur et endpoint d’inférence

`python ai/serve.py` expose le modèle sur `http://127.0.0.1:4176` :

```
POST /assess
Content-Type: application/json

{ "requestId": "REQ-…", "providerId": "p1", "amount": 15000, "currency": "XAF",
  "status": "pending", "documents": ["invoice"], "history": {} }
```

La réponse contient `score`, `recommendation` (`approve`/`review`/`reject`), `reasonCodes`, `alerts` et `model`, avec `advisoryOnly: true`. Le serveur est local et ne doit pas être exposé publiquement sans authentification.

> **Avertissement — avis uniquement.** Les résultats du modèle sont **consultatifs** : ils ne constituent ni une décision médicale, ni une autorisation de prise en charge, ni un ordre de paiement. La validation médicale et l’autorisation restent humaines, avec la séparation des rôles décrite au chapitre 4 (le validateur ne peut pas exécuter le paiement). Aucune sortie de l’IA ne doit déclencher automatiquement un décaissement, et aucune donnée médicale réelle ne doit être soumise au modèle.

### Assistant documentaire local (LLM + RAG)

Un second modèle local, **`Qwen/Qwen2.5-0.5B-Instruct`**, est chargé par `ai/rag.py` pour fournir un assistant documentaire et une explication des avis. Il tourne sur CPU, sans clé API et sans appel réseau à l’exécution. Il est **préchauffé en arrière-plan au démarrage** du service (désactivable avec `IDM_LLM_PRELOAD=0`) ; `/health` répond immédiatement puis `assistant.loaded` passe à `true`. État installé vérifié : `model.safetensors` = `988097824` octets, SHA-256 `fdf756fa7fcbe7404d5c60e26bff1a0c8b8aa1f72ced49e7dd0210fe288fb7fe`. Latence mesurée sur CPU : `/ask` ≈ 44–61 s, explication `/assess` ≈ 45 s.

Un adaptateur LoRA entraîné localement peut modifier les poids du Qwen : `python ai/train_llm.py --epochs 2 --out ai/models/llm-adapter` produit un adaptateur séparé vérifié par taille/SHA-256, puis `ai/rag.py` vérifie les empreintes du modèle de base et de l'adaptateur et fusionne `W = W + B·A·(alpha/r)` en mémoire au chargement. Le jeu `ai/data/llm_qa.jsonl` contient 42 paires QA FR/EN ancrées sur les sources locales ; l'adaptateur livré ici a été entraîné sur 38 exemples avec validation sur 4, rang 8, 180 224 paramètres entraînables, 38 étapes CPU, perte finale 0,684766 et perte de validation 0,552950. L'adaptateur = 724320 octets, SHA-256 `3f9318f61076f53b5ab90d3f70173c6b6e395e87e99ff19540dcf17384a4dfa0`. Désactivation : `IDM_LLM_ADAPTER=0`; contrôle du modèle de base : taille plus SHA-256 contre `scripts/qwen-manifest.json`. L'adaptateur reste réversible, jamais requis par les règles déterministes, et ne modifie ni `/assess` ni la trace. Les trois fiches camerounaises sont des informations publiques d’orientation (hôpitaux, régulation pharmaceutique, mutuelles) relevées sur des sites officiels le 10 décembre 2026 : elles citent leurs URL, ne contiennent ni donnée personnelle, ni secret, ni contenu clinique, et leur présence ne vaut pas partenariat ABIHO. `README.md`, `api/schema.sql` et `server/providers.js` sont exclus de l’index car ils contiennent respectivement les comptes de démonstration, le mot de passe MySQL local et des noms de secrets webhook. L’artefact d’audit est généré par `python ai/build_rag_index.py` dans `ai/knowledge/rag-index.json`.

Le bouton **Assistant IA** de la barre supérieure ouvre une fenêtre de question/réponse. Les réponses sont ancrées sur les extraits indexés, citent `[S1]`, `[S2]`, etc., et rappellent qu’elles ne valident rien. Avant affichage, les phrases qui inventent une modalité absente (numéro, carte, formulaire, espèces) ou qui contredisent la gouvernance (validateur ou patient exécutant un paiement, espèces versées au patient, négation du paiement direct au prestataire en FR ou EN, prestataire présenté comme payeur) sont retirées ; si la réponse est entièrement filtrée, le service renvoie une réponse extractive déterministe préfixée par « Selon la documentation locale : ». Lorsque les extraits viennent des fiches camerounaises, le prompt inclut quelques exemples de style FR/EN (bonne ville, réponse factuelle, refus si l’information est absente). Une question de coordonnées reçoit les lignes de contact mot pour mot ; une question de tarif ou de montant qu’aucun extrait ne peut étayer est refusée par « Information non disponible dans la documentation locale. » plutôt que comblée par une valeur inventée. Le LLM ne modifie **ni le score, ni la recommandation** de `/assess` : il ajoute seulement `explanation`, `sources`, `explanationAvailable` et `model.llm`. Ces explications ne sont pas écrites dans la trace ni dans `care_requests.aiAssessment`, qui reste limitée aux métadonnées non cliniques.

Téléchargement : `npm run ai:download` télécharge directement les artefacts depuis Hugging Face via Node (`https.request`, DNS public et redirections manuelles) par plages de 8 Mo et les écrit dans `ai/models/downloads/` sous leurs noms d’origine (les artefacts MiniLM restent préfixés `minilm-`). La reprise s’appuie sur un fichier d’état `.chunks.json` : un chunk n’est marqué terminé qu’après une écriture complète et vérifiée. Le proxy navigateur `:4175` reste disponible en secours (`node scripts/model-downloader.js`). Le fichier principal `model.safetensors` doit faire `988097824` octets avec l’empreinte SHA-256 `fdf756fa7fcbe7404d5c60e26bff1a0c8b8aa1f72ced49e7dd0210fe288fb7fe`. Un hash invalide supprime l’état et impose un re-téléchargement complet : ne jamais installer un fichier dont la taille ou l’empreinte diffère du manifeste. Sans modèle installé, `/ask` répond « assistant indisponible » et `/assess` fonctionne toujours avec le moteur déterministe et le classifieur NLI.

### Conseiller de frais de soins (consultatif)

La vue membre **Frais de soins** (`#/costs`, module `assets/js/cost-advisor.js`) personnalise la gestion des frais à partir des données locales du membre : formule et ancienneté, cotisations des douze derniers mois, solde d’épargne, plafonds et historique des demandes de soins. Elle produit un budget mensuel recommandé, une répartition par type de soin, une projection sur trois mois, une comparaison frais standard/Premium et des recommandations priorisées. Tous les montants sont calculés dans le navigateur, sans écriture MySQL, sans écriture dans la trace et sans paiement.

L’explication textuelle s’affiche en deux temps : une **explication déterministe** instantanée, calculée à partir des mêmes indicateurs, puis, si le LLM local produit une réponse pertinente et ancrée, un **complément documentaire** via `POST /ask` avec ses sources. Une réponse hors sujet (tableau de tarifs générique) ou « information non disponible » est écartée : le panneau conserve l’explication déterministe. Dans tous les cas, le conseiller reste **advisoryOnly** : il n’approuve aucune demande, ne déclenche aucun décaissement et ne remplace pas un avis médical.

### Traductions brouillons

Aucune traduction n’a été inventée ni générée par le modèle. Les locales `bam`, `bum`, `bbj` et `nnh` sont préparées avec des jetons neutres (nom de produit, sigles) et un repli automatique vers `fr`/`en` ; elles sont signalées `⚠` dans le sélecteur avec un rappel de validation native. Le modèle peut produire des libellés, mais toute proposition de traduction resterait un **brouillon** (`draft`) : elle ne remplace jamais un texte validé et ne doit pas être présentée comme officielle.

---

## 15. Internationalisation (i18n)

Codes utilisés par l’application (convention locale, pas nécessairement des codes ISO 639-3) :

| Code | Langue | Statut de validation |
|---|---|---|
| `fr` | Français | Langue de référence, validée. |
| `en` | English | Traduction validée. |
| `bam` | Bamum / Bamoun (`bax` ISO 639-3) | **Brouillon**, non validé par des locuteurs natifs. |
| `bum` | Bulu (`bum` ISO 639-3) | **Brouillon**, non validé par des locuteurs natifs. |
| `bbj` | Ghomala’ (`bbj` ISO 639-3) | **Brouillon**, non validé par des locuteurs natifs. |
| `nnh` | Ngiemboon (`nnh` ISO 639-3) | **Brouillon**, non validé par des locuteurs natifs. |

Règles de repli : le français (`fr`) est la langue par défaut. Si une clé est absente de la langue sélectionnée, l’application essaie successivement `en`, puis `fr`, puis affiche la clé elle-même en dernier recours ; elle ne doit jamais inventer de traduction à partir du modèle IA. Le statut « non validé » des langues locales doit rester visible : le sélecteur affiche un avertissement `⚠` et un message rappelant la relecture native requise lors de la sélection. Avant tout usage officiel ou déploiement, les brouillons doivent être relus et validés par des locuteurs natifs.

---

## 16. Trace des actions et vérification

Les actions sensibles (validation, rejet, facture, paiement, modification des règles, abonnement Premium) sont inscrites dans une **trace en ajout seul** (*append-only*) : les événements ne sont jamais modifiés ni supprimés. Une correction s’ajoute comme un nouvel événement, ce qui conserve l’historique complet.

Chaque entrée comporte un horodatage UTC, l’acteur et son rôle, l’action, la référence de l’objet et un détail. Les entrées sont chaînées par empreinte : le hash d’une entrée intègre celui de l’entrée précédente, de sorte qu’une altération du journal soit détectable.

- Lecture : `GET api/state.php?scope=trace&requestId=…&limit=50` (consultation paginée, également visible dans Administration → Transparence).
- Vérification : `GET api/state.php?scope=trace&verify=1` — parcourt la chaîne, indique le nombre d’entrées vérifiées et le premier écart éventuel. Cet endpoint est **en lecture seule** : il ne corrige ni ne réécrit la trace.
- Écriture : `POST api/state.php?scope=trace` avec `eventId`, `eventType`, `actorId`, `actorName`, `actorRole` et `payload`. Le serveur ignore `seq`, `hash`, `prev_hash` et `created_at` fournis par le client ; seules les métadonnées (identifiants, références, montants, codes de motif) sont conservées, jamais le texte diagnostique.

Si la vérification échoue, la trace ne doit pas être utilisée comme preuve : remonter l’incident avant toute exploitation. En mode démonstration, la persistance reste assurée par MySQL via `api/state.php` ; la copie `localStorage` n’est qu’un cache.

Contrôle final effectué : `GET api/state.php?scope=trace&verify=1` renvoie `valid: true` sur la chaîne `idimeps-main`. La colonne `care_requests.aiAssessment` ne reçoit que des métadonnées non cliniques (`score`, `recommendation`, `reasonCodes`, `source`, `assessedAt`, `advisoryOnly`) ; le texte diagnostique n’est ni persisté dans cette colonne ni écrit dans la trace.

---

## 17. Limites et précautions

- **Paiements réels** : aucun paiement live n’est possible sans clés d’opérateur, URL publique en **HTTPS** (`PUBLIC_BASE_URL`) et **webhooks déclarés** chez chaque fournisseur avec les mêmes secrets que dans `.env`. Par défaut, `PAYMENT_MODE=sandbox` : seules des simulations sont effectuées. La confirmation manuelle reste réservée au sandbox.
- **Assistant LLM** : Qwen2.5-0.5B-Instruct est un petit modèle local, lent sur CPU et limité aux huit sources indexées. Il peut se tromper ou manquer une information ; l’utilisateur doit vérifier toute réponse avant de l’utiliser. Les fiches hospitalières, pharmaceutiques et mutualistes sont des informations publiques d’orientation, non contractuelles, dont les coordonnées et conditions peuvent changer. Aucun secret ni compte de démonstration n’est indexé.
- **Traductions** : les libellés Bamum, Bulu, Ghomala’ et Ngiemboon issus de l’IA sont des brouillons. Une **validation par des locuteurs natifs** est indispensable avant toute utilisation officielle ; l’interface doit continuer à signaler leur statut non validé.
- **Redémarrage manuel** : WAMP/MySQL, `node server/server.js`, `node scripts/model-downloader.js` et `python ai/serve.py` ne démarrent pas automatiquement. Après une modification de `.env`, un arrêt du service Windows `wampmysqld64` ou un redémarrage de Windows, relancer les services concernés à la main.
- **Données et sécurité** : ne pas soumettre de données médicales réelles au modèle ni à la démonstration. Les identifiants MySQL et les comptes de démonstration doivent être remplacés sur un serveur réel, et l’endpoint IA ne doit pas être exposé sans protection.
