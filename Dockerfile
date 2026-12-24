# IDIMEPS-Santé — image complète (application Node + PHP/MySQL + assistant IA local).
# Un seul port exposé : $PORT (4173 par défaut). Aucune clé API externe requise.
FROM node:20-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=4173 \
    HOST=0.0.0.0 \
    IDM_AI_PORT=4176 \
    HF_HUB_OFFLINE=1 \
    TRANSFORMERS_OFFLINE=1

RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 python3-pip python3-venv \
      php-cli php-mysql \
      mariadb-server mariadb-client \
      curl ca-certificates procps \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY ai/requirements.txt ./ai/requirements.txt
# PyTorch CPU uniquement : évite les roues CUDA (~2 Go) qui font échouer le build.
RUN python3 -m pip install --no-cache-dir --break-system-packages \
      --index-url https://download.pytorch.org/whl/cpu \
      torch==2.5.1+cpu \
 && python3 -m pip install --no-cache-dir --break-system-packages \
      -r ai/requirements.txt

COPY . .

# Télécharge et vérifie (taille + SHA-256) le LLM Qwen2.5-0.5B-Instruct.
RUN python3 scripts/fetch-model.py \
    && chmod +x scripts/start-deploy.sh \
    && mkdir -p server/data

EXPOSE 4173

HEALTHCHECK --interval=30s --timeout=10s --start-period=180s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null || exit 1

CMD ["/bin/bash", "/app/scripts/start-deploy.sh"]
