# IDIMEPS-Santé — brief documentaire fourni par le porteur de projet

Ce fichier regroupe uniquement des informations déjà transmises par le porteur du projet ou présentes dans le dépôt. Il sert de source d'ancrage au LLM local. Il ne contient ni mot de passe, ni donnée médicale réelle, ni décision exécutoire.

## Finalité

Plateforme ABIHO « IDIMEPS-Santé » : épargne solidaire, participation de la diaspora et prise en charge de soins pour des mutuelles communautaires de santé au Cameroun. Interface statique vanilla, serveur Node sans dépendance pour `/api/*`, MySQL WAMP comme source de vérité, `localStorage` utilisé seulement comme cache.

## Règles de paiement et de rôles

- Le paiement est **direct au prestataire** uniquement ; aucun espèces au patient.
- Le validateur ne peut pas exécuter le paiement : `authorizerId` diffère de `executorId`.
- Le service caisse (`u5`) exécute le paiement après réception de la facture finale.
- Le médecin référent valide le bien-fondé médical ; la caisse exécute le décaissement.
- Note exacte attendue sur un paiement direct : « Paiement direct à l’établissement partenaire. »
- `PAYMENT_MODE=sandbox` par défaut. Live Stripe/Flutterwave/Mobile Money non testable sans clés opérateur, comptes marchands, HTTPS public et webhooks déclarés.

## Frais et formules (règles de démonstration)

- Cotisation standard : 1,5 % ; Premium : 0,3 %.
- Diaspora standard : 2 % ; Premium : 0,5 %.
- Abonnement Premium : 0 % de frais sur les opérations.
- Formules Premium : 2 500 XAF/mois, 25 000 XAF/an, 5 EUR/mois, 50 EUR/an ; badge « 2 mois offerts ».

## Aide à la décision

- L’IA est **consultative** : elle produit un score, des recommandations, des codes motif et des alertes.
- Elle ne valide aucune demande, n’autorise aucun décaissement et ne donne pas d’avis médical.
- Un humain approuve ; seule la caisse exécute le paiement.
- Les règles automatiques et le classifieur NLI local restent la base déterministe. Le LLM local ne fait qu’expliquer et répondre sur la documentation, sans remplacer ces règles.
- Aucune donnée clinique réelle ne doit être soumise au modèle. Les textes cliniques ne sont pas inscrits dans la trace.

## Traçabilité

- Journal append-only inviolable : `trace_chain_head` + `trace_events`, hash SHA-256 chaîné, chain `idimeps-main`.
- Événements : `ai.assessment`/`ai_decision`, `human_approval`, `human_rejection`, `invoice_recorded`, `direct_payment`.
- Le navigateur ne peut pas écrire `seq`, `hash`, `prev_hash` ni `created_at` : le serveur les ignore et signe chaque événement.
- Endpoint : `api/state.php?scope=trace`, vérification avec `verify=1`.
- `care_requests.aiAssessment` conserve uniquement des métadonnées : score, recommandation, codes, source, date, `advisoryOnly`.

## Internationalisation

- Langues prioritaires : `fr`, `en`, `bam`, `bum`, `bbj`, `nnh`.
- Repli : langue demandée → `en` → `fr` → clé.
- Les quatre langues locales sont des brouillons non validés, signalés `⚠` dans le sélecteur, avec repli automatique vers `fr`/`en`.
- Aucune traduction locale n’a été inventée. Validation par un locuteur natif requise avant usage officiel.
- Codes applicatifs conservés : `bam` (collision ISO avec Bambara ; Bamum = `bax`), `bum`, `bbj`, `nnh`.

## Modèles IA locaux

- Classifieur NLI : `MoritzLaurer/multilingual-MiniLMv2-L6-mnli-xnli`, MIT, fine-tuné localement sur des exemples FR/EN, avec `--skip-unvalidated` pour exclure les lignes `DRAFT`.
- Assistant LLM retenu : `Qwen/Qwen2.5-0.5B-Instruct`, exécuté localement via Transformers, sans appel réseau à l’exécution.
- Le LLM est ancré par RAG sur les fichiers du dépôt et ce brief ; il ne doit jamais inventer une règle absente des sources.
- Recommandations intégrées dans le modèle : RAG documentaire local, embeddings locaux hors ligne, LoRA vérifié par taille/SHA-256, alertes d’anomalies consultatives, extraction de facture/OCR à confirmer par un humain, traduction locale brouillon, transcription vocale brouillon et classifieur NLI. Aucune de ces fonctions ne valide, ne paie, ne diagnostique ni ne modifie la trace.

## Ports et services

- `4173` : serveur Node de paiement (`node server/server.js`).
- `4175` : proxy local de téléchargement des artefacts IA (`node scripts/model-downloader.js`).
- `4176` : service d’avis IA local (`python ai/serve.py`).
- WAMP/Apache/MySQL : `http://127.0.0.1/idimeps-sante/`.

## Comptes de démonstration (rôles uniquement, sans mots de passe)

- `marie@abiho.cm` : membre.
- `paul@abiho.cm` : membre.
- `aminatou@abiho.cm` : diaspora.
- `admin@abiho.cm` : administration.
- `caisse@abiho.cm` : caisse, seul exécutant des paiements.
- `medecin@abiho.cm` : médecin référent.
- `hcy@abiho.cm` : prestataire.
