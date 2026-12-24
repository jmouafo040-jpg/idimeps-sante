# Déploiement complet — IDIMEPS-Santé

Une image Docker unique lance :
- l’application web et l’API de paiement Node (`$PORT`, 4173 par défaut) ;
- le pont PHP/MySQL local (`127.0.0.1:80`) + MariaDB ;
- l’assistant IA RAG/LLM local (`127.0.0.1:4176`), avec LoRA vérifié.

Le navigateur ne parle qu’au port public : `/api/*`, `/api/db` (canal navigateur)
et `/api/ai/ask|assess|health` (proxy vers l’IA). Les canaux `payments` et `trace`
restent **serveur à serveur** et ne sont jamais exposés.

## Pré-requis
- Un serveur avec **≥ 3 Go de RAM** et **≥ 4 Go de disque** (LLM ~988 Mo + torch CPU).
- Accès Internet au build pour récupérer les dépendances Python et le modèle
  `Qwen/Qwen2.5-0.5B-Instruct` (vérifié par taille et SHA-256). Aucune clé API
  externe n’est nécessaire ; à l’exécution l’IA est hors ligne.

## Option A — Render Free (sans carte bancaire, recommandé pour commencer)
1. Sur https://render.com, connecter le compte GitHub et choisir **New → Blueprint**.
2. Sélectionner le dépôt `jmouafo040-jpg/idimeps-sante` (`render.yaml` détecté).
3. Plan **Free**, image `Dockerfile.lite` : application, MySQL/MariaDB, paiements
   sandbox et évaluation consultative `/assess` (règles déterministes).
   Le RAG/LLM est désactivé en mode léger (`IDM_LITE=1`) faute de RAM (512 Mo).
4. Déployer. L’URL publique sera `https://idimeps-sante.onrender.com`.
   - `IDM_DB_KEY` et `IDM_DB_PASS` sont générés automatiquement par Render.
   - `PAYMENT_MODE=sandbox` par défaut.
   - Le plan Free met le service en veille après inactivité et ne conserve pas
     la base après redéploiement.

## Option A2 — Render Starter (application + assistant IA complet)
Ajouter une carte bancaire sur Render, puis **New → Blueprint** en choisissant
`render-full.yaml` (`Dockerfile`, `IDM_LITE=0`). Le LLM Qwen 0.5B + LoRA + RAG
(88 documents) est chargé au démarrage ; prévoir ~3 Go de RAM et ~4 Go de disque.

## Option B — Railway
1. Sur https://railway.app → **New Project → Deploy from GitHub repo**.
2. Choisir `idimeps-sante` : `railway.json` et `Dockerfile` sont détectés.
3. Ajouter les variables `IDM_DB_KEY` et `IDM_DB_PASS` (valeurs aléatoires).
4. Générer un domaine public dans l’onglet Settings.

## Option C — VPS (Docker)
```bash
git clone https://github.com/jmouafo040-jpg/idimeps-sante.git
cd idimeps-sante
docker build -t idimeps-sante .
docker run -d --name idimeps -p 4173:4173 \
  -e IDM_DB_KEY="$(openssl rand -base64 24)" \
  -e IDM_DB_PASS="$(openssl rand -base64 18)" \
  idimeps-sante
```
Puis ouvrir `http://<IP-du-serveur>:4173`. Pour HTTPS, placer un reverse proxy
(Nginx + Let’s Encrypt) devant le port 4173.

## Vérification
```bash
curl http://<URL>/api/health        # {"ok":true,"mode":"sandbox",...}
curl http://<URL>/api/ai/health     # assistant.loaded=true, documents=88
curl -X POST http://<URL>/api/ai/ask \
  -H 'Content-Type: application/json' \
  -d '{"question":"Que dit la règle de paiement direct ?","lang":"fr"}'
```

## Sécurité
- Ne jamais mettre de clés live (`STRIPE_SECRET_KEY`, `ORANGE_MONEY_API_KEY`, …)
  dans le dépôt : elles sont lues depuis l’environnement du serveur.
- `PAYMENT_MODE=sandbox` par défaut ; le mode live exige HTTPS, webhooks déclarés
  et identifiants marchands.
- L’IA reste **consultative** : un humain approuve, la caisse exécute le paiement.
