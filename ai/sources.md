# Sources — service d'avis IA local IDIMEPS-Santé

> **DRAFT / BROUILLON.** Service **non clinique**, purement **consultatif** : il n'autorise, n'approuve ni ne paie aucune prise en charge. Un être humain valide ; seule la caisse exécute le paiement. Aucune traduction de contenu clinique n'a été produite.

Ce document recense les sources publiques utilisées pour construire `ai/data/train.jsonl` et les règles de démonstration ABIHO. Les identifiants de la colonne `source` du jeu de données renvoient aux sections ci-dessous. Aucun accès réseau n'est nécessaire à l'exécution : les URL servent uniquement de référence documentaire.

---

## 1. Sources publiques — politique / administration (principes généraux)

Ces sources documentent des **principes généraux de couverture santé et de protection financière**. Elles ne définissent pas les règles ABIHO et ne contiennent aucune affirmation médicale. Elles ne constituent pas une législation camerounaise.

| ID | Source | URL | Type | Ce que cela étaye |
|---|---|---|---|---|
| `WHO-UHC` | WHO — *Universal health coverage (UHC)* (fact sheet) | https://www.who.int/news-room/fact-sheets/detail/universal-health-coverage-(uhc) | Politique / administration | Définition de la couverture santé universelle : accès aux services nécessaires sans difficulté financière, protection contre les dépenses directes. |
| `WB-UHC` | World Bank — *Universal Health Coverage* | https://www.worldbank.org/en/topic/universalhealthcoverage | Politique / administration | principes de financement de la santé, accès équitable et protection financière ; contexte général uniquement. |
| `MINSANTE-CSU` | Cameroun — Ministère de la Santé publique, portail officiel (lien vers le portail « Couverture Santé Universelle ») | https://www.minsante.cm/ | Administration (Cameroun) | Existence d'un dispositif national de Couverture Santé Universelle ; **aucun détail opérationnel ABIHO n'en est tiré**. |
| `SDG3` | Nations Unies — ODD 3, cible 3.8 (couverture santé universelle et protection financière) | https://sdgs.un.org/goals/goal3 | Politique / administration | Cadre international de référence de la protection financière en santé. |

**Limite importante :** ces textes sont des références de politique publique. Les taux, plafonds et règles de la démonstration (1,5 % / 0,3 %, 2 % / 0,5 %, plafonds, délai de carence, paiement direct) proviennent **uniquement** des fichiers de démonstration du projet (section 3) et ne doivent pas être présentés comme la réglementation camerounaise en vigueur.

---

## 2. Sources publiques — linguistique

| ID | Source | URL | Type | Ce que cela étaye |
|---|---|---|---|---|
| `UNICODE-CLDR` | Unicode Common Locale Data Repository (CLDR) | https://www.unicode.org/cldr/ | Linguistique | Données locales (orthographe, symboles, noms de langues) — **pas** des traductions de textes de politique. |
| `CLDR-NNH` | CLDR — fichier de locale `nnh` (Ngiemboon) | https://github.com/unicode-org/cldr/blob/main/common/main/nnh.xml | Linguistique | Termes vérifiables utilisés comme exemples dans les lignes `nnh-*` : `Shwóŋò ngiembɔɔn` (ngiemboon), `Kàmalûm` (Cameroun), `nkáb` (monnaie), `lyɛ̌ʼ` (jour), `ngilísè` (anglais), `felaŋsée` (français). |
| `CLDR-INDEX` | CLDR — index des fichiers de locale `common/main` | https://github.com/unicode-org/cldr/tree/main/common/main | Linguistique | Vérification de couverture : **`nnh.xml` existe ; `bax.xml`, `bum.xml` et `bbj.xml` n'existent pas.** |

### Couverture des langues locales demandées

| Code | Langue | Fichier CLDR | Statut dans `train.jsonl` |
|---|---|---|---|
| `nnh` | Ngiemboon | `nnh.xml` présent | placeholders explicites contenant **uniquement** des tokens CLDR vérifiés ; aucune phrase traduite. |
| `bax` | Bamum | absent | placeholder brut, **aucune traduction**. |
| `bum` | Bulu | absent | placeholder brut, **aucune traduction**. |
| `bbj` | Ghomala | absent | placeholder brut, **aucune traduction**. |

> **OBLIGATION DE VALIDATION.** Les traductions **camérounaises en langues locales doivent être validées par des locuteurs natifs** avant tout usage réel. CLDR ne couvre que `nnh` parmi les quatre langues locales : il fournit des métadonnées de locale (noms, symboles, calendrier), **pas** une traduction des règles ABIHO ni des politiques de santé. Les textes `bax`, `bum`, `bbj` et `nnh` du jeu d'entraînement sont marqués `DRAFT`/`PLACEHOLDER` dans le champ `validation` et **ne doivent pas être utilisés pour produire des décisions**. Aucun contenu clinique n'a été traduit.

---

## 3. Sources locales du projet — règles ABIHO de démonstration (non publiques)

Ces fichiers sont fournis avec le projet ; ce sont des **règles de démonstration**, pas des sources publiques ni des textes réglementaires.

| ID | Fichier | Règles couvertes |
|---|---|---|
| `ABIHO-DEMO-BILLING` | `shared/billing.js` | Taux cotisation locale 1,5 % Payant / 0,3 % Premium ; transfert diaspora 2 % / 0,5 % ; abonnement Premium sans frais. |
| `ABIHO-DEMO-RULES` | `server/data/seed-state.json` → `rules`, et `README.md` §4 | Plafonds par type de soin (Consultation 50 000, Hospitalisation 600 000, Pharmacie 120 000, Laboratoire 50 000 FCFA), délai de carence 30 jours, exclusions, paiement direct obligatoire, séparation des rôles (validation vs caisse), facture requise avant paiement, prestataires partenaires, doublons, montants excessifs, autorisation requise. |
| `ABIHO-DEMO-REQUESTS` | `server/data/seed-state.json` → `requests` | Documents administratifs de la démonstration (dont « Compte-rendu d'urgence ») et références d'autorisation. La règle d'orientation urgence est marquée **DRAFT** : elle n'est pas une directive clinique. |
| `ABIHO-DEMO-AI-RECOMMENDATIONS` | `ai/knowledge/ai-recommendations.md` | Recommandations IA intégrées à l'assistant : RAG local, embeddings locaux, LoRA vérifié, alertes/anomalies, extraction/OCR, traduction brouillon, speech-to-text, NLI, garde-fous. Aucune fonction ne valide, ne paie, ne diagnostique ni ne modifie la trace. |
| `DOC-SOURCE` | `Plateforme_Digitale_Collecte_Fonds_Mutuelle_Sante.docx` (document fourni avec le projet) | Contexte métier d'épargne santé, soutien diaspora et paiement direct à l'établissement partenaire. |

---

## 4. Modèle, jeux de données et licence

| ID | Source | URL | Type | Détail |
|---|---|---|---|---|
| `HF-MODEL` | `MoritzLaurer/multilingual-MiniLMv2-L6-mnli-xnli` | https://huggingface.co/MoritzLaurer/multilingual-MiniLMv2-L6-mnli-xnli | Modèle | NLI multilingue (XLM-RoBERTa 6 couches, ~428 Mo safetensors). Étiquettes `entailment` / `neutral` / `contradiction`. Licence **MIT**. |
| `MIT-LICENSE` | Open Source Initiative — MIT License | https://opensource.org/license/mit | Licence | Termes de la licence du modèle. |
| `XNLI` | Conneau *et al.*, *XNLI: Evaluating Cross-lingual Sentence Representations* | https://arxiv.org/abs/1809.05053 | Jeu de données | Paires prémisse/hypothèse traduites professionnellement en 15 langues. Le français est couvert ; **aucune des langues locales camerounaises demandées n'y figure**. |
| `MNLI` | Williams *et al.*, *A Broad-Coverage Challenge Corpus for NLI* (MNLI) | https://arxiv.org/abs/1704.05426 | Jeu de données | Corpus anglais MultiNLI utilisé pour l'entraînement du modèle. |
| `MINILM` | Wang *et al.*, *MiniLM: Deep Self-Attention Distillation* | https://arxiv.org/abs/2002.10957 | Méthode | Distillation du modèle 6 couches. |
| `MODEL-PAPER` | Laurer *et al.* (2022), *Less Annotating, More Classifying* | https://osf.io/74b8k | Publication | Article décrivant le modèle et son entraînement. |
| `HF-DOCS` | Hugging Face — Transformers documentation | https://huggingface.co/docs/transformers/ | Technique | Référence de `AutoTokenizer`, `AutoModelForSequenceClassification` et `Trainer`. |

**Avertissement de performance :** le modèle a été entraîné sur l'anglais (MNLI) et 15 langues XNLI, dont le français, mais **pas** sur `bax`, `bum`, `bbj` ou `nnh`. Le transfert interlingue peut fonctionner dans une certaine mesure ; la fiabilité est inconnue et non validée pour ces langues. Les résultats du service sont donc des **avis indicativeurs de brouillon**, jamais des décisions.

---

## 5. Utilisation des sources dans `train.jsonl`

- Les lignes `fr-*` et `en-*` reformulent des **principes administratifs / règles de démonstration** sous forme de paires prémisse/hypothèse avec étiquette NLI et code de motif.
- Les lignes `nnh-*`, `bax-*`, `bum-*`, `bbj-*` sont des **placeholders** : leurs textes ne sont pas des traductions et portent `validation: "DRAFT placeholder text - not a translation; native speaker validation REQUIRED"`.
- Aucune ligne n'affirme de fait médical, de diagnostic, de posologie ou de recommandation thérapeutique.
- Les codes de motifs (`reason_code`) sont : `PREMIUM_RATE`, `DIASPORA_RATE`, `DIRECT_PAYMENT`, `SEPARATION_OF_ROLES`, `EMERGENCY_REFERRAL`, `INVOICE_REQUIRED`, `PROVIDER_CONTRACT`, `DUPLICATE_REQUEST`, `EXCESSIVE_AMOUNT`, `MISSING_AUTHORIZATION`.
