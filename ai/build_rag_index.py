#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Construit l'index documentaire local utilisé par le RAG d'IDIMEPS-Santé.

L'index est un artefact d'audit : `ai/rag.py` reconstruit le même index en
mémoire au démarrage. Ce script permet de vérifier quelles sources et quels
extraits sont effectivement anonymisés, découpés et indexés. Aucun appel réseau,
aucune écriture hors de `ai/knowledge/rag-index.json`.
"""

from __future__ import annotations

import json
from pathlib import Path

AI_DIR = Path(__file__).resolve().parent
import sys

sys.path.insert(0, str(AI_DIR))

from rag import SOURCES, KnowledgeBase  # noqa: E402

OUT = AI_DIR / "knowledge" / "rag-index.json"


def main() -> int:
    kb = KnowledgeBase()
    payload = {
        "version": 1,
        "purpose": "Index lexical local (BM25) pour l'assistant documentaire IDIMEPS-Santé",
        "sources": list(SOURCES),
        "documents": kb.docs,
        "avgdl": round(kb.avgdl, 4),
        "idf": kb.idf,
        "terms": [dict(counter) for counter in kb.terms],
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print("[IDM-RAG] %d extrait(s) indexés depuis %d source(s)" % (len(kb.docs), len(SOURCES)))
    print("[IDM-RAG] index écrit dans %s" % OUT)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
