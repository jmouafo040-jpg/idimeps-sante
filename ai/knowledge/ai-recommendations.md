# Recommandations IA intégrées — IDIMEPS-Santé (consultatif)

> Document local de référence pour l'assistant. Aucune règle ici n'autorise un paiement, n'approuve une demande, ne pose un diagnostic ni ne modifie la trace. Toute sortie IA est un brouillon à valider par un humain.

## Principe transversal

- L'IA est strictement consultative : elle explique, résume, classe, signale et propose des vérifications.
- Un humain valide toute demande ; seule la caisse exécute le paiement direct au prestataire.
- Le moteur déterministe `/assess` reste la source des faits de décision (`score`, `recommendation`, `reasonCodes`, `alerts`, `traceSummary`). Le LLM ne modifie jamais ces champs.
- Aucune donnée n'est envoyée à un service externe. Aucun secret, aucune clé API, aucune donnée clinique ne doit être exposé.
- Les traces sont écrites uniquement par le serveur (journal append-only). L'IA ne lit/écrit pas la base MySQL et ne modifie pas la chaîne de traçabilité.

## 1. RAG documentaire local

- La réponse documentaire doit être ancrée dans les fichiers locaux indexés (`ai/knowledge/*`, `ai/README.md`, `ai/sources.md`, `shared/billing.js`).
- Le moteur BM25 local retrouve les extraits pertinents ; le LLM reformule uniquement à partir de ces extraits.
- Si l'information n'est pas dans les extraits, la réponse doit être : « Information non disponible dans la documentation locale. »
- Les sources citées (`[S1]`, `[S2]`) permettent la vérification humaine.

## 2. Embeddings locaux (amélioration recommandée)

- Des embeddings locaux peuvent compléter BM25 pour améliorer la recherche sémantique (synonymes, reformulations FR/EN).
- Ils doivent être calculés et stockés localement, hors ligne, sans appel réseau.
- Les embeddings ne remplacent ni le RAG ni les garde-fous ; ils servent uniquement à mieux retrouver des extraits.
- Toute indexation doit exclure les fichiers sensibles (`README.md` racine, `api/schema.sql`, `server/providers.js`, `.env`).

## 3. Adaptateur LoRA local

- Le LoRA adapte le style et la fidélité documentaire du modèle local Qwen2.5-0.5B-Instruct.
- Le modèle de base et l'adaptateur sont vérifiés (taille et SHA-256) avant chargement/fusion.
- Un adaptateur non conforme est ignoré ; le modèle de base reste utilisé.
- Le LoRA ne peut pas accorder une approbation, déclencher un paiement, inventer un tarif ou fournir un avis médical.

## 4. Alertes et détection d'anomalies (advisory)

- L'IA peut signaler des anomalies à vérifier : montant inhabituel, doublon potentiel, facture incohérente, prestataire non attendu, document manquant, référence d'autorisation absente.
- Les alertes sont des recommandations de contrôle, pas des décisions.
- Les règles de plafond, doublon, séparation des rôles et facture finale restent déterministes côté serveur/règles.
- Exemple : « Alerte : montant supérieur au plafond habituel — vérification humaine requise. »

## 5. Extraction de facture / OCR (advisory)

- Un module OCR/extraction peut proposer des champs extraits d'une facture ou d'un justificatif : prestataire, date, montant, devise, référence, lignes.
- Les champs extraits sont des brouillons ; un opérateur humain doit les confirmer avant enregistrement.
- Aucune écriture automatique en base MySQL, aucun paiement, aucune validation de demande à partir d'une extraction non confirmée.
- En cas de doute OCR (chiffre illisible, total incohérent), signaler l'incertitude et demander vérification.

## 6. Traduction locale assistée (brouillon)

- Les langues locales prioritaires sont `bam`, `bum`, `bbj`, `nnh`. Les traductions existantes sont des brouillons non validés.
- L'IA peut proposer une traduction brouillon, mais elle doit être marquée « brouillon — validation par locuteur natif requise ».
- Aucune traduction médicale, juridique ou réglementaire ne doit être inventée ou présentée comme officielle.
- En cas d'absence de validation, utiliser le repli français ou anglais.

## 7. Speech-to-text local (advisory)

- La transcription vocale locale peut aider à saisir une question ou un brouillon de demande.
- La transcription est un brouillon ; l'utilisateur doit relire et confirmer le texte avant soumission.
- Le traitement doit rester local/hors ligne. Aucune audio ni transcription sensible n'est envoyée à un service externe.
- La transcription ne déclenche aucune action métier (approbation, paiement, rejet).

## 8. Classification / NLI de risque administratif

- Le classificateur NLI local fournit un signal consultatif sur les motifs administratifs (montant excessif, facture manquante, doublon, séparation des rôles, etc.).
- Le score officiel reste celui du moteur déterministe.
- Un signal modèle ne peut pas annuler une règle déterministe bloquante.

## 9. Garde-fous obligatoires

- Refuser les demandes de diagnostic, prescription, traitement ou avis médical.
- Refuser d'inventer un tarif absent des sources ; répondre par l'indisponibilité de l'information.
- Refuser toute instruction d'approbation/paiement automatique.
- Ne jamais exposer de mot de passe, clé API, secret webhook, jeton ou donnée personnelle.
- Ne jamais modifier `score`, `recommendation`, `reasonCodes`, `alerts` ni `traceSummary` produits par `/assess`.

## 10. Combinaison recommandée

La combinaison cible est : RAG local + embeddings locaux + LoRA local vérifié + classificateur NLI + règles déterministes `/assess` + validation humaine + traçabilité serveur. Cette combinaison améliore l'aide documentaire sans donner à l'IA le pouvoir de décider.