#!/usr/bin/env python3
"""IDIMEPS-Santé — téléchargement vérifié du LLM local Qwen2.5-0.5B-Instruct.

Télécharge uniquement les artefacts du manifeste `scripts/qwen-manifest.json` et
vérifie taille + SHA-256 de chacun avant installation dans `ai/models/llm`.
Aucune clé API, aucun envoi de données : fichiers publics Hugging Face.

Usage : python3 scripts/fetch-model.py
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MANIFEST = ROOT / "scripts" / "qwen-manifest.json"
SOURCE = "https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct/resolve/main"
CHUNK = 1024 * 1024


def download_verified(url: str, expected_size: int, expected_sha: str, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    last_error = None
    for attempt in range(1, 4):
        sha = hashlib.sha256()
        total = 0
        fd, tmp_name = tempfile.mkstemp(prefix=".idm-", dir=str(dest.parent))
        try:
            with os.fdopen(fd, "wb") as out, urllib.request.urlopen(url, timeout=180) as resp:
                while True:
                    block = resp.read(CHUNK)
                    if not block:
                        break
                    sha.update(block)
                    total += len(block)
                    out.write(block)
            if total != expected_size:
                raise RuntimeError(f"taille invalide {total}, attendu {expected_size} pour {dest.name}")
            actual = sha.hexdigest()
            if actual.lower() != expected_sha.lower():
                raise RuntimeError(f"SHA-256 invalide {actual}, attendu {expected_sha} pour {dest.name}")
            os.replace(tmp_name, dest)
            print(f"[IDM-MODEL] OK {dest.name} ({total} octets, sha256={actual[:12]}…)", flush=True)
            return
        except Exception as exc:
            last_error = exc
            print(f"[IDM-MODEL] Essai {attempt}/3 échoué pour {dest.name}: {exc}", flush=True)
            if attempt < 3:
                time.sleep(3 * attempt)
        finally:
            if os.path.exists(tmp_name):
                os.unlink(tmp_name)
    raise RuntimeError(f"téléchargement impossible après 3 essais: {last_error}")


def main() -> int:
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    install_dir = ROOT / manifest["installDir"]
    for item in manifest["expected"]:
        dest = install_dir / item["canonicalName"]
        if dest.is_file() and dest.stat().st_size == item["size"]:
            digest = hashlib.sha256(dest.read_bytes()).hexdigest()
            if digest.lower() == item["sha256"].lower():
                print(f"[IDM-MODEL] Déjà vérifié : {dest.name}", flush=True)
                continue
        url = f"{SOURCE}/{item['canonicalName']}"
        print(f"[IDM-MODEL] Téléchargement : {url}", flush=True)
        download_verified(url, int(item["size"]), item["sha256"], dest)
    print("[IDM-MODEL] Modèle local prêt et vérifié (hors ligne à l'exécution).", flush=True)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"[IDM-MODEL] ERREUR : {exc}", file=sys.stderr)
        raise SystemExit(1)
