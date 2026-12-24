# Service d'avis IA local — IDIMEPS-Santé (DRAFT)

> **AVERTISSEMENT IMPORTANT**
> Ce module est **non clinique** et purement **consultatif**. Il **n'autorise, n'approuve ni ne paie** aucune prise en charge : il renvoie uniquement un score, une recommandation et des codes de motif à destination d'un **opérateur humain**. Après validation humaine, seul le compte **Caisse** exécute le paiement direct à l'établissement partenaire.
> Les textes en langues locales (bamum `bax`, bulu `bum`, ghomala `bbj`, ngiemboon `nnh`) sont des **placeholders DRAFT** et doivent être validés par des **locuteurs natifs** avant tout usage. **Aucun contenu clinique n'a été traduit.**

---

## 1. Périmètre

Le service applique une approche NLI (Natural Language Inference) : une prémisse administrative est comparée à une hypothèse, avec trois étiquettes `entailment`, `neutral`, `contradiction`. Les motifs sont des règles de démonstration ABIHO (pas le droit camerounais) :

| Code de motif | Règle de démonstration |
|---|---|
| `PREMIUM_RATE` | Cotisation locale 1,5 % Payant / 0,3 % Premium |
| `DIASPORA_RATE` | Transfert diaspora 2 % Payant / 0,5 % Premium |
| `DIRECT_PAYMENT` | Paiement direct à l'établissement, jamais en espèces au patient |
| `SEPARATION_OF_ROLES` | Le compte qui valide ne peut pas exécuter le paiement |
| `EMERGENCY_REFERRAL` | Signalement d'urgence + document administratif (règle DRAFT) |
| `INVOICE_REQUIRED` | Facture finale requise avant décaissement |
| `PROVIDER_CONTRACT` | Prestataire partenaire / conventionné uniquement |
| `DUPLICATE_REQUEST` | Doublon détecté avant tout paiement |
| `EXCESSIVE_AMOUNT` | Montant supérieur au plafond de démonstration |
| `MISSING_AUTHORIZATION` | Référence d'autorisation requise avant paiement |

Sources détaillées et URL : [`ai/sources.md`](sources.md). Jeu d'entraînement : [`ai/data/train.jsonl`](data/train.jsonl) (60 exemples illustratifs).

---

## 2. Installation

Python 3.9+ recommandé. Les roues Python doivent être téléchargées manuellement via le proxy navigateur (`scripts/model-downloader.js`, port 4175) car le shell n'a pas d'accès Internet.

```bash
python -m pip install -r ai/requirements.txt
```

Le jeu minimal est volontairement réduit : `torch` (CPU), `transformers`, `tokenizers`, `safetensors`, `numpy`. **`datasets`, `scikit-learn` et `pandas` ne sont pas nécessaires** : `ai/train.py` lit le JSONL avec le module standard `json` et transmet des listes/dicts Python à `Trainer`. Si votre version de `transformers` exige `accelerate`, décommentez la ligne correspondante dans `requirements.txt`.

Les artefacts du modèle sont déjà présents dans `ai/models/downloads/` (`minilm-model.safetensors` ~428 Mo, `minilm-config.json`, `minilm-tokenizer.json`, `minilm-tokenizer_config.json`, `minilm-sentencepiece.bpe.model`). `train.py` les copie dans un dossier temporaire sous leurs noms canoniques au moment de l'entraînement ; il ne modifie pas le dossier `downloads/`.

**Aucun téléchargement réseau n'est effectué par défaut** : `HF_HUB_OFFLINE=1` et `TRANSFORMERS_OFFLINE=1` sont posés avant l'import de `transformers`, et les charges utilisent `local_files_only=True`. L'option `--allow-download` est un opt-in explicite.

---

## 3. Vérification des données (sans dépendance)

```bash
python ai/train.py --check-data
python ai/train_llm.py --check-data
```

Cette commande ne nécessite que la bibliothèque standard et affiche le nombre d'exemples, la répartition par langue/étiquette et le nombre de lignes marquées DRAFT.

---

## 4. Entraînement

```bash
python ai/train.py --epochs 2 --batch-size 8 --max-length 256 --out ai/models/advisory
```

Options :

| Option | Défaut | Rôle |
|---|---|---|
| `--epochs` | `2` | Nombre d'époques |
| `--batch-size` | `8` | Taille de lot par appareil |
| `--max-length` | `256` | Longueur maximale de la paire prémisse/hypothèse |
| `--out` | `ai/models/advisory` | Dossier de sortie (modèle + tokenizer + `advisory_meta.json`) |
| `--data` | `ai/data/train.jsonl` | Jeu d'exemples |
| `--eval-ratio` | `0.1` | Holdout déterministe (10 % des lignes) |
| `--lr` | `2e-5` | Taux d'apprentissage |
| `--skip-unvalidated` | désactivé | Exclut les lignes DRAFT / non validées |
| `--allow-download` | désactivé | Autorise explicitement un téléchargement HF |
| `--check-data` | désactivé | Valide le JSONL puis quitte |

`IDM_MODEL_DIR` permet de pointer vers un autre dossier de modèle local contenant `config.json`. En l'absence de modèle ou de dépendances, le script affiche une erreur explicite et quitte avec le code 2 ; le service de démonstration reste utilisable en mode règle déterministe.

> Le modèle de base est entraîné sur MNLI/XNLI (anglais, français et 13 autres langues XNLI). Il **n'a pas été entraîné** sur `bax`, `bum`, `bbj` ou `nnh`. Les performances en langues locales sont inconnues : ne jamais s'appuyer sur le modèle pour une décision dans ces langues.

---

## 5. Lancement du service

```bash
python ai/serve.py
```

Écoute sur `127.0.0.1:4176` uniquement. Le serveur est **sans effet de bord** : aucune écriture, aucun appel réseau, aucun paiement. Si `ai/models/advisory` contient un modèle entraîné, il est chargé en local et ajoute un signal pondéré (5 points maximum par signal) aux règles déterministes ; sinon le moteur de règles déterministe est utilisé seul. Dans tous les cas, les règles déterministes constituent le filet de sécurité et ne peuvent pas être annulées par le modèle.

```bash
curl http://127.0.0.1:4176/health
curl -X POST http://127.0.0.1:4176/assess \
  -H "Content-Type: application/json" \
  -d "{\"requestId\":\"PC-2026-0158\",\"amount\":60000,\"currency\":\"XAF\",\"providerId\":\"hcy\",\"memberId\":\"u1\",\"status\":\"invoiced\",\"documents\":[{\"type\":\"estimate\"}],\"history\":{\"similarRequests\":1},\"notes\":{\"careType\":\"consultation\"}}"
```

Réponse (exemple, valeurs indicatives) :

```json
{
  "requestId": "PC-2026-0158",
  "score": 0,
  "recommendation": "reject",
  "reasonCodes": ["EXCESSIVE_AMOUNT", "INVOICE_REQUIRED", "MISSING_AUTHORIZATION", "DUPLICATE_REQUEST"],
  "alerts": ["Amount 60000.0 XAF exceeds the demo ceiling for consultation (50000 XAF).", "..."],
  "traceSummary": "request=PC-2026-0158; score=0/100; recommendation=reject; failed_checks=4; codes=...; no clinical text retained",
  "model": { "name": "MoritzLaurer/multilingual-MiniLMv2-L6-mnli-xnli", "mode": "deterministic-fallback", "trained": false, "draft": true, "status": "no trained model in ai/models/advisory (deterministic fallback active)" },
  "advisoryOnly": true,
  "draft": true,
  "disclaimer": "ADVISORY ONLY - this service does not authorize, approve or pay any claim. ..."
}
```

Champs acceptés par `/assess` : `requestId`, `amount`, `currency`, `providerId`, `memberId`, `status`, `documents` (chaînes ou objets `{type,name,kind}`), `history` (`authorizationRef`, `duplicate`, `similarRequests`, `approverId`, `cashierId`, `contractedProviders`, `providerContract`, `feeRate`, `invoiceSubmitted`, `urgent`, `paymentMethod`), `notes` (objet : `careType`, `operation`, `premium`, `urgent`, `paymentMethod`, `paymentRequested`, `sameActor`, `authorizationRef`). `notes`/`history` sont utilisés uniquement pour des contrôles administratifs structurés ; **aucun texte de diagnostic n'est accepté ni renvoyé** (`traceSummary` ne contient jamais de contenu clinique).

En-têtes CORS : `Access-Control-Allow-Origin: *`, méthodes `GET, POST, OPTIONS`.

---

## 6. Assistant documentaire local (RAG + LLM)

En plus du classifieur NLI, le service charge un **LLM local** `Qwen/Qwen2.5-0.5B-Instruct` (environ 1 Go, CPU, sans clé API ni appel réseau). Le modèle est placé dans `ai/models/llm/` sous les noms canoniques Transformers (`config.json`, `generation_config.json`, `tokenizer_config.json`, `tokenizer.json`, `vocab.json`, `merges.txt`, `model.safetensors`). Les fichiers bruts téléchargés restent dans `ai/models/downloads/` sous leurs noms d’origine (`config.json`, `model.safetensors`, …), distincts des artefacts MiniLM préfixés `minilm-`. Le service **préchauffe** le LLM en arrière-plan au démarrage (`IDM_LLM_PRELOAD=0` pour désactiver) : `/health` répond immédiatement, puis `assistant.loaded` passe à `true` après une quinzaine de secondes sur CPU.

**État installé et vérifié :** `model.safetensors` = `988097824` octets, SHA-256 `fdf756fa7fcbe7404d5c60e26bff1a0c8b8aa1f72ced49e7dd0210fe288fb7fe`. Latence mesurée sur CPU (poste de développement) : `/ask` ≈ 44–61 s, explication `/assess` ≈ 45 s. Le service reste **advisoryOnly** ; ces durées n’affectent ni le score ni la décision.

### Ancrage documentaire

Le RAG (`ai/rag.py`) découpe les sources locales en extraits et les retrouve par similarité lexicale BM25 déterministe. Un adaptateur LoRA optionnel peut modifier les poids du LLM (voir plus bas) sans changer ce mécanisme de récupération. Le découpage suit les titres de section : un extrait ne mélange pas deux fiches, et le titre de section donne un bonus de classement pour qu'une question nommant une entité (« UMUSACOL », « CENAME », « Laquintinie ») retrouve d'abord la fiche correspondante. Les élisions françaises (`l'UMUSACOL`, `qu'est-ce`) sont séparées et les pluriels réguliers ramenés au singulier avant la recherche. Une question qui nomme un domaine (hôpitaux, pharmacies, mutuelles) est servie en priorité par la fiche correspondante, sauf si elle porte aussi sur une règle de paiement ou de gouvernance. Les variantes françaises (`payé`, `payer`, `remboursé`) sont rapprochées de `paiement` / `remboursement` pour que la règle du paiement direct reste trouvable. Quand la question nomme une ville, les extraits qui ne la mentionnent pas sont écartés. Une question de coordonnées lit la ligne de contact de l'établissement nommé (adresse, standard, urgences, courriel). Les termes de titre trop génériques (`hôpital`, `cameroun`, `publique`…) ne donnent pas de bonus. Sources actuellement indexées :

- `ai/knowledge/project-brief.md` (brief fourni par le porteur du projet) ;
- `ai/knowledge/costs-guide.md` (méthode de gestion personnalisée des frais de soins) ;
- `ai/knowledge/hospitals-cameroun.md`, `ai/knowledge/pharmacies-cameroun.md` et `ai/knowledge/mutuelles-cameroun.md` (fiches publiques d'orientation sur des hôpitaux, la régulation pharmaceutique et des mutuelles camerounais, avec URL et date de consultation ; aucune donnée personnelle, aucun contenu clinique et aucune règle de paiement ABIHO) ;
- `ai/README.md` et `ai/sources.md` (périmètre, règles et limites du service IA) ;
- `ai/knowledge/ai-recommendations.md` (recommandations IA intégrées : RAG local, embeddings locaux, LoRA vérifié, alertes, extraction/OCR, traduction brouillon, speech-to-text, NLI et garde-fous) ;
- `shared/billing.js` (taux de frais de démonstration).

`README.md`, `api/schema.sql` et `server/providers.js` sont **exclus** de l’index : ils contiennent respectivement les comptes de démonstration, le mot de passe MySQL local et des noms de secrets webhook. Aucun secret n’est transmis au LLM. L’index auditables est généré par :

```bash
python ai/build_rag_index.py
```

Il est écrit dans `ai/knowledge/rag-index.json`. Le service reconstruit le même index en mémoire au démarrage ; le fichier sert à vérifier les extraits effectivement indexés.

Avant affichage, chaque phrase générée est contrôlée : les modalités absentes des extraits (numéro, carte, formulaire, espèces…) et les contradictions de gouvernance (validateur ou patient exécutant un paiement, espèces versées au patient, négation du paiement direct au prestataire en FR ou EN) sont supprimées. Une liste numérotée (le petit modèle en produit parfois de tronquées) et une contradiction géographique connue (Laquintinie présentée à Yaoundé, CHU ou Hôpital Central présentés à Douala) sont également rejetées. Lorsque les extraits proviennent des fiches hôpitaux, pharmacies ou mutuelles, le prompt de `/ask` inclut quelques exemples de style FR/EN (réponse factuelle, bonne ville, refus si l’information est absente) : ils guident le petit modèle sans remplacer les extraits ni les contrôles. Si le LLM est indisponible ou si sa réponse est entièrement filtrée, le service renvoie une **réponse extractive déterministe** : les phrases des extraits qui recoupent le plus la question, préfixées par « Selon la documentation locale : ». Une question anglaise utilise le même pont lexical FR/EN pour retrouver les extraits et recouper la réponse. Une question de tarif, de prix, d'honoraires ou de montant est refusée si aucun extrait ne cite de montant en devise : les fiches ne reproduisent volontairement aucun tarif, et le service préfère « Information non disponible dans la documentation locale. » à un prix inventé. Une question sans extrait pertinent reçoit le même refus localisé plutôt qu'une réponse hors documentation.

### Endpoints

```bash
curl http://127.0.0.1:4176/health
curl -X POST http://127.0.0.1:4176/ask \
  -H "Content-Type: application/json" \
  -d "{\"question\":\"Que dit la règle de paiement direct ?\",\"lang\":\"fr\"}"
```

`POST /ask` renvoie `answer`, `sources` (identifiants `S1`, `S2`… et fichiers cités), `available`, `advisoryOnly: true` et `model`. Si l’information n’est pas dans les extraits, le LLM doit répondre « Information non disponible dans la documentation locale. »

`POST /assess` conserve exactement le même `score` et la même `recommendation` que le moteur déterministe / le classifieur NLI. Il ajoute seulement `explanation`, `sources`, `explanationAvailable` et `model.llm`. Le LLM ne valide rien, n’autorise aucun décaissement et ne rédige aucun texte clinique. La génération d’explication est **opt-in** : envoyer `"withExplanation": true` dans le corps de la requête, pour que l’évaluation de routine reste instantanée. En l’absence du modèle ou si la réponse n’est pas ancrée, `explanation` est vide et `explanationAvailable` vaut `false`.

### Téléchargement du LLM

`npm run ai:download` récupère les fichiers depuis Hugging Face avec `https.request` (DNS public + redirections HTTPS manuelles), par plages de 8 Mo, en reprenant les chunks absents via `ai/models/downloads/model.safetensors.chunks.json` et en vérifiant l’empreinte finale. Le proxy navigateur `:4175` reste disponible en secours. Le fichier principal doit être vérifié avant installation :

- taille attendue : `988097824` octets ;
- SHA-256 attendu : `fdf756fa7fcbe7404d5c60e26bff1a0c8b8aa1f72ced49e7dd0210fe288fb7fe`.

Un fichier préalloué à la bonne taille peut rester rempli de zéros si les plages échouent : vérifier toujours l’en-tête safetensors et l’empreinte, puis recopier les fichiers validés dans `ai/models/llm/`.

### Entraînement LoRA et modification de poids (RAG conservé)

Le RAG reste la source de vérité documentaire. En complément, un **adaptateur LoRA** peut modifier les poids du LLM local : `ai/train_llm.py` gèle le modèle de base, entraîne un petit adaptateur (rang 8, `q_proj`/`v_proj` des 8 dernières couches, ~180 000 paramètres) sur `ai/data/llm_qa.jsonl`, puis écrit `ai/models/llm-adapter/adapter.safetensors` et `ai/models/llm-adapter/adapter-manifest.json`.

```bash
python ai/train_llm.py --check-data   # validation du JSONL, sans dépendance
python ai/train_llm.py --dry-run      # tokenisation et budget mémoire, sans entraîner
python ai/train_llm.py --epochs 2     # CPU : ~15 min sur le poste de développement
```

- **78 paires QA FR/EN** ancrées sur les fiches locales (`project-brief`, `costs-guide`, hôpitaux, pharmacies, mutuelles, `ai-recommendations`) ; aucune donnée clinique, aucun secret, aucun tarif inventé. Les 36 paires ajoutées couvrent toutes les recommandations : RAG local, embeddings hors ligne, LoRA vérifié, alertes d'anomalies, extraction/OCR, traduction brouillon, speech-to-text, NLI consultatif, garde-fous et combinaison recommandée. Les réponses de refus reprennent mot pour mot « Information non disponible dans la documentation locale. » (ou sa version anglaise).
- Le **modèle de base est vérifié** (taille + SHA-256) contre `scripts/qwen-manifest.json` avant tout entraînement. Un fichier non conforme est refusé.
- L’adaptateur est **séparé et réversible**. À l’inférence, `ai/rag.py` vérifie le SHA-256 de l’adaptateur et du modèle de base, puis **fusionne** `W = W + B·A·(alpha/r)` en mémoire : les poids effectivement utilisés sont modifiés, sans surcoût de calcul.
- Un adaptateur absent, de mauvaise taille, corrompu ou associé à un autre modèle de base est **ignoré** ; le service repart du modèle de base. Le RAG, les garde-fous, le refus tarifaire et `advisoryOnly` restent actifs.
- Variables : `IDM_LLM_ADAPTER=0` désactive l’adaptateur, `IDM_LLM_ADAPTER_DIR` change son dossier, `IDM_LLM_VERIFY_BASE=0` allège le contrôle SHA-256 du modèle de base (la taille reste vérifiée).
- `/health` expose `assistant.adapter` (`active`, `tag`, `sha256`, `finalLoss`, `status`) et `assistant.mode = "local-llm-rag+lora"` lorsque l’adaptateur est fusionné. `/assess` conserve exactement le même `score`, la même `recommendation` et les mêmes `reasonCodes`.

> Le fine-tuning ne remplace jamais une règle métier : il ajuste le style et la fidélité de génération du petit modèle. Une réponse non ancrée reste filtrée et remplacée par le repli extractif.

### Recommandations IA intégrées

Toutes les recommandations validées pour le projet sont intégrées comme **connaissances consultatives** et **exemples LoRA** :

- RAG documentaire local et réponse « information non disponible » hors sources ;
- embeddings locaux (orientation uniquement, hors ligne, jamais de secret dans l'index) ;
- adaptateur LoRA vérifié par taille/SHA-256 puis fusionné en mémoire ;
- alertes d'anomalies : montant inhabituel, doublon, facture incohérente, document manquant, autorisation absente ;
- extraction de facture / OCR : champs proposés comme brouillon, confirmés par un humain, aucune écriture MySQL ni paiement automatique ;
- traduction locale : brouillon marqué « validation par locuteur natif requise », repli fr/en ;
- transcription vocale locale : brouillon relu et confirmé, aucune action métier déclenchée ;
- classificateur NLI : signal consultatif, une règle déterministe bloquante ne peut pas être annulée ;
- combinaison cible : RAG + embeddings + LoRA + NLI + `/assess` déterministe + validation humaine + trace serveur.

La source d'ancrage est `ai/knowledge/ai-recommendations.md`, indexée par `ai/build_rag_index.py` et reprise dans `ai/data/llm_qa.jsonl`. `/health` expose `assistant.integratedRecommendations` pour vérifier la présence de ces garde-fous. Aucune recommandation n'autorise une décision clinique, une approbation, un paiement ou une écriture dans la trace.

---

## 7. Helper Node.js

```js
const { assess } = require('./scripts/ai-review');

(async () => {
  const advice = await assess({
    requestId: 'PC-2026-0158',
    amount: 60000,
    currency: 'XAF',
    providerId: 'hcy',
    memberId: 'u1',
    status: 'invoiced',
    documents: [{ type: 'estimate' }],
    history: { similarRequests: 1 },
    notes: { careType: 'consultation' }
  });
  if (!advice) {
    // Service absent : continuer avec la décision humaine habituelle.
    return;
  }
  console.log(advice.recommendation, advice.reasonCodes, advice.disclaimer);
})();
```

`assess(request)` renvoie une promesse résolue vers l'avis ou vers `null` en cas d'erreur, de timeout ou de réponse invalide (timeout par défaut 1 500 ms, configurable avec `IDM_AI_TIMEOUT_MS`, `IDM_AI_HOST`, `IDM_AI_PORT`). Ne jamais utiliser ce retour pour déclencher un paiement automatique.

---

## 8. État de validation

| Langue | Code | Contenu du jeu | Validation |
|---|---|---|---|
| Français | `fr` | Règles administratives / démo reformulées | Illustratif, aucun fait clinique |
| Anglais | `en` | Idem | Illustratif, aucun fait clinique |
| Ngiemboon | `nnh` | Placeholders avec tokens CLDR vérifiés (`nkáb`, `Kàmalûm`, `lyɛ̌ʼ`, …) | **DRAFT — validation par locuteur natif requise** |
| Bamum | `bax` | Placeholder brut (aucune couverture CLDR) | **DRAFT — validation par locuteur natif requise** |
| Bulu | `bum` | Placeholder brut (aucune couverture CLDR) | **DRAFT — validation par locuteur natif requise** |
| Ghomala | `bbj` | Placeholder brut (aucune couverture CLDR) | **DRAFT — validation par locuteur natif requise** |

CLDR ne couvre que `nnh` parmi ces quatre langues locales et fournit des métadonnées de locale, **pas des traductions de règles**. Voir [`ai/sources.md`](sources.md). Les lignes non validées portent `validation: "DRAFT placeholder text - not a translation; native speaker validation REQUIRED"` et peuvent être exclues avec `--skip-unvalidated`.

---

## 9. Limites et gouvernance

- Jeu de 60 exemples **illustratifs** : ce n'est pas un jeu de validation, ni une base de connaissances médicale.
- Les taux et plafonds sont ceux de la **démo ABIHO**, pas une réglementation officielle.
- Le score et la recommandation sont des **avis** ; `approve` signifie « recommander l'approbation à un humain », jamais « approuver » automatiquement.
- Le classifieur NLI peut se tromper, notamment hors français/anglais. Les règles déterministes priment toujours.
- Le LLM local peut produire une formulation inexacte : il est ancré sur les neuf sources documentaires indexées et n’a pas accès à la base de données ni au journal de trace. Ses réponses ne sont pas des décisions et ne doivent jamais être copiées comme motivation officielle sans relecture humaine. Les fiches hospitalières, pharmaceutiques et mutualistes sont des informations publiques d’orientation, non contractuelles : leurs coordonnées et conditions peuvent changer.
- Le RAG lexical peut manquer un document pertinent ; une réponse « Information non disponible dans la documentation locale. » est préférable à une invention.
- Aucune donnée médicale réelle, aucun diagnostic et aucune posologie ne doivent être saisis dans ce service.
- Pour la production : authentification, contrôle d'accès, journal d'audit persistant, chiffrement et conformité réglementaire sont nécessaires.
