#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""IDIMEPS-Santé — ancrage documentaire local (RAG) pour le LLM d'assistance.

Aucun appel réseau. Les documents sont lus dans le dépôt, découpés en extraits,
puis retrouvés par similarité lexicale (BM25). Le LLM local ne reçoit que ces
extraits : il ne doit jamais inventer une règle absente des sources.

Ce module est purement consultatif : aucune fonction ici ne valide une demande,
n'autorise un paiement ou n'écrit dans une base de données.
"""

from __future__ import annotations

# Offline by default: the RAG layer must never fetch anything at runtime.
import os

os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")

import math
import re
import threading
import hashlib
import json
from collections import Counter
from pathlib import Path

AI_DIR = Path(__file__).resolve().parent
ROOT = AI_DIR.parent
LLM_DIR = Path(
    os.environ.get("IDM_LLM_DIR") or str(AI_DIR / "models" / "llm")
).resolve()
# Adaptateur LoRA optionnel : vérifié par SHA-256 puis fusionné dans les poids.
ADAPTER_DIR = Path(
    os.environ.get("IDM_LLM_ADAPTER_DIR") or str(AI_DIR / "models" / "llm-adapter")
).resolve()
ADAPTER_ENABLED = os.environ.get("IDM_LLM_ADAPTER", "1") != "0"
ADAPTER_SCHEMA = "idimeps.llm-adapter/1"
LLM_MODEL_NAME = "Qwen/Qwen2.5-0.5B-Instruct"
QWEN_MANIFEST = ROOT / "scripts" / "qwen-manifest.json"

# Sources déjà présentes dans le dépôt ou fournies par le porteur du projet.
# README.md (comptes de démonstration), api/schema.sql (mot de passe MySQL) et
# server/providers.js (secrets webhook) sont volontairement exclus de l'index.
SOURCES = (
    "ai/knowledge/project-brief.md",
    "ai/knowledge/costs-guide.md",
    "ai/README.md",
    "ai/sources.md",
    "shared/billing.js",
    # Fiches publiques d'orientation (sites officiels camerounais, consultés le
    # 10 décembre 2026). Elles ne contiennent ni donnée personnelle, ni secret,
    # ni contenu clinique, ni règle de paiement propre à ABIHO.
    "ai/knowledge/hospitals-cameroun.md",
    "ai/knowledge/pharmacies-cameroun.md",
    "ai/knowledge/mutuelles-cameroun.md",
    # Recommandations IA intégrées (consultatif, hors ligne, validation humaine).
    "ai/knowledge/ai-recommendations.md",
)

STOPWORDS = {
    "le", "la", "les", "un", "une", "des", "de", "du", "et", "ou", "est", "sont",
    "pour", "par", "sur", "dans", "avec", "sans", "ne", "pas", "ce", "cette",
    "ces", "que", "qui", "quoi", "comment", "pourquoi", "quand", "où", "a", "au",
    "aux", "en", "il", "elle", "ils", "elles", "nous", "vous", "se", "son", "sa",
    "ses", "leur", "leurs", "mon", "ma", "mes", "ton", "ta", "tes", "plus", "moins",
    "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "with", "without",
    "is", "are", "was", "were", "be", "been", "this", "that", "these", "those",
    "it", "its", "how", "why", "when", "where", "what", "which", "who", "do", "does", "did",
    "can", "must", "should", "may", "not", "no", "yes", "from", "by", "as", "at",
}

_WORD_RE = re.compile(r"[\wÀ-ÿ']+", re.UNICODE)
# Villes utilisées pour restreindre la recherche quand la question en nomme
# une : une question sur Yaoundé ne doit pas recevoir la fiche de Douala.
CITY_TERMS = {
    "yaoundé", "douala", "bafoussam", "ngaoundéré", "garoua", "bamenda",
    "buea", "limbe", "kribi", "maroua", "bertoua", "ebolowa", "kouekong",
    "dschang", "bafang", "foumban",
}
# Signaux de domaine : une question qui parle d'hôpitaux, de pharmacies ou de
# mutuelles est d'abord servie par la fiche correspondante, sauf si elle porte
# aussi sur une règle de paiement ou de gouvernance (auquel cas on garde tout).
DOMAIN_TERMS = {
    "hospitals-cameroun.md": {
        "hôpital", "hôpitaux", "hopital", "hopitaux", "chu", "hcy", "clinique",
        "laquintinie", "bafoussam", "hospitalier",
    },
    "pharmacies-cameroun.md": {
        "pharmacie", "pharmacies", "pharmacien", "pharmaciens", "médicament",
        "medicament", "médicaments", "cename", "onpc", "dpml", "lanacome",
    },
    "mutuelles-cameroun.md": {
        "mutuelle", "mutuelles", "umusacol", "fenamusca", "fenamuscam",
        "fodemuc", "ifomas", "cnps", "csu",
    },
}
_GOVERNANCE_QUERY_TERMS = {
    "paiement", "payer", "paye", "payé", "payés", "payées", "remboursement", "tracabilite",
    "traçabilité", "validation", "valide", "approbation", "approuver",
    "caisse", "prestataire", "demande", "regle", "règle", "plafond",
    "cotisation", "frais", "score", "risque", "fraude", "audit",
}
# Entités nommées : une question qui les cite doit rester sur leur fiche, même
# si elle emploie un mot de gouvernance (« cotisations de l'UMUSACOL » ne doit
# pas renvoyer les frais de la démonstration ABIHO).
_ENTITY_TERMS = {
    "umusacol", "fenamuscam", "fenamusca", "fodemuc", "ifomas", "cnps", "csu",
    "cename", "onpc", "dpml", "lanacome", "laquintinie", "chu", "hcy",
    "bafoussam", "yaoundé", "douala",
}
# Termes trop génériques pour justifier à eux seuls le bonus de titre.
_GENERIC_HEADING_TERMS = {
    "hôpital", "hôpitaux", "hopital", "hopitaux", "pharmacie", "pharmacies",
    "mutuelle", "mutuelles", "cameroun", "santé", "sante", "documentation",
    "fiche", "fiches", "repère", "repères", "public", "publique", "publics",
    "publiques", "région", "region", "régional", "regional", "centrale",
}
_GENERATION_LOCK = threading.Lock()
_LLM_LOAD_LOCK = threading.Lock()

# Pont lexical FR/EN déterministe. La documentation est rédigée en français ;
# une question anglaise doit tout de même retrouver les bons extraits, et une
# réponse anglaise doit pouvoir être recoupée avec le contexte français.
BRIDGE_EN_FR = {
    "care": "soins", "healthcare": "soins", "health": "santé",
    "cost": "frais", "costs": "frais", "fee": "frais", "fees": "frais",
    "advisor": "conseiller", "advice": "conseil", "advisory": "consultatif",
    "payment": "paiement", "payments": "paiement", "pay": "payer",
    "provider": "prestataire", "providers": "prestataires",
    "member": "membre", "members": "membres",
    "claim": "demande", "claims": "demandes",
    "request": "demande", "requests": "demandes",
    "contribution": "cotisation", "contributions": "cotisations",
    "subscription": "abonnement", "wallet": "solde", "balance": "solde",
    "budget": "budget", "recommended": "recommandé",
    "recommendation": "recommandation", "recommendations": "recommandations",
    "trace": "traçabilité", "traceability": "traçabilité", "audit": "audit",
    "rule": "règle", "rules": "règles",
    "document": "document", "documentation": "documentation",
    "invoice": "facture", "approval": "approbation", "approve": "approuver",
    "cash": "espèces", "hospital": "hôpital", "hospitals": "hôpitaux",
    "hospitalization": "hospitalisation", "clinic": "clinique", "clinics": "cliniques",
    "pharmacy": "pharmacie", "pharmacies": "pharmacies",
    "pharmacist": "pharmacien", "pharmacists": "pharmaciens",
    "mutual": "mutuelle", "mutuals": "mutuelles",
    "insurance": "assurance", "insurances": "assurances",
    "region": "région", "regional": "régional",
    "address": "adresse", "location": "localisation",
    "opening": "ouverture", "hours": "horaires",
    "yaounde": "yaoundé", "douala": "douala", "bafoussam": "bafoussam",
    "ngaoundere": "ngaoundéré",
    "works": "fonctionne", "work": "fonctionne", "apply": "appliquer",
    "doctor": "médecin", "referring": "référent", "account": "compte",
    "premium": "premium", "diaspora": "diaspora", "ceiling": "plafond",
    "exclusion": "exclusion", "waiting": "attente", "delay": "délai",
    "security": "sécurité", "hash": "empreinte",
    "final": "finale", "means": "signifie", "mean": "signifie",
    "check": "vérifier", "before": "avant", "after": "après",
    "allows": "permet", "allow": "permet", "only": "uniquement",
    "exists": "existe", "exist": "existe",
}

# Variantes françaises : les fiches parlent de « paiement », une question dit
# « payé » ou « payer ». Sans ce rapprochement, une question sur le paiement
# direct des hôpitaux ne retrouve pas la règle correspondante.
SYNONYMES_FR = {
    "payé": "paiement", "paye": "paiement", "payer": "paiement",
    "paie": "paiement", "payés": "paiement", "payées": "paiement",
    "remboursé": "remboursement", "rembourse": "remboursement",
    "rembourser": "remboursement", "remboursements": "remboursement",
}


def _query_tokens(text: str) -> list[str]:
    """Tokens de la question, enrichis des variantes lexicales françaises."""
    out: list[str] = []
    for term in _tokens(text):
        out.append(term)
        mapped = SYNONYMES_FR.get(term)
        if mapped and mapped != term:
            out.append(mapped)
    return list(dict.fromkeys(out))


def _fold(word: str) -> str:
    """Ramène les pluriels réguliers à leur forme singulière pour la recherche.

    Évite qu'une question « hôpitaux » ne retrouve pas un extrait qui parle
    d'un « hôpital », ou « mutuelles » un extrait qui dit « mutuelle ».
    """
    if len(word) >= 6 and word.endswith("aux"):
        return word[:-3] + "al"
    if len(word) >= 6 and word.endswith("s") and not word.endswith("ss"):
        return word[:-1]
    return word


def _tokens(text: str) -> list[str]:
    # Les élisions françaises (« l'UMUSACOL », « qu'est-ce », « d'Yaoundé »)
    # sont séparées pour que le nom propre reste un terme recherchable.
    normalized = str(text).lower().replace("'", " ").replace("’", " ")
    out = []
    for raw in _WORD_RE.findall(normalized):
        word = raw.strip("'’")
        if len(word) >= 3 and word not in STOPWORDS:
            out.append(_fold(word))
    return out


def _chunks():
    """Découpe les sources en extraits d'au plus ~1400 caractères."""
    index = 0
    for rel in SOURCES:
        path = ROOT / rel
        if not path.is_file():
            continue
        try:
            text = path.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        heading = ""
        buffer = ""
        for paragraph in re.split(r"\n\s*\n", text):
            paragraph = paragraph.strip()
            if not paragraph:
                continue
            if paragraph.startswith("#"):
                # Un nouveau titre ouvre une nouvelle section : on ne mélange
                # pas deux sections dans le même extrait (sinon un extrait
                # « CHU Yaoundé » peut contenir la liste de tous les hôpitaux
                # et fausser le classement de la recherche).
                if len(buffer.strip()) >= 200:
                    yield {
                        "id": "S%d" % (index + 1),
                        "source": rel + (" · " + heading if heading else ""),
                        "text": buffer.strip(),
                    }
                    index += 1
                    buffer = ""
                heading = paragraph.lstrip("# ").strip()
            candidate = (buffer + "\n\n" + paragraph).strip() if buffer else paragraph
            if buffer and len(candidate) > 1400:
                yield {
                    "id": "S%d" % (index + 1),
                    "source": rel + (" · " + heading if heading else ""),
                    "text": buffer.strip(),
                }
                index += 1
                buffer = buffer.strip()[-240:] + "\n\n" + paragraph
            else:
                buffer = candidate
        if buffer.strip():
            yield {
                "id": "S%d" % (index + 1),
                "source": rel + (" · " + heading if heading else ""),
                "text": buffer.strip(),
            }
            index += 1


class KnowledgeBase:
    """Petit moteur BM25 local, sans dépendance externe."""

    def __init__(self):
        self.docs = list(_chunks())
        self.terms = [Counter(_tokens(doc["text"])) for doc in self.docs]
        # Titres de section : un terme du titre est un signal fort pour une
        # question qui nomme une entité (« UMUSACOL », « CENAME », etc.).
        self.headings = [
            set(_tokens(doc["source"].split(" · ")[-1])) for doc in self.docs
        ]
        lengths = [sum(counter.values()) for counter in self.terms]
        self.avgdl = (sum(lengths) / len(lengths)) if lengths else 1.0
        df = Counter()
        for counter in self.terms:
            df.update(counter.keys())
        total = max(1, len(self.docs))
        self.idf = {
            term: math.log(1.0 + (total - freq + 0.5) / (freq + 0.5))
            for term, freq in df.items()
        }

    def retrieve(self, query: str, top_k: int = 4) -> list[dict]:
        raw = _query_tokens(query)
        if not raw or not self.docs:
            return []
        # Expansion FR/EN : on ajoute l'équivalent français des mots anglais
        # pour que la recherche lexicale trouve les extraits francophones.
        qtokens = []
        for term in raw:
            qtokens.append(term)
            mapped = BRIDGE_EN_FR.get(term) or BRIDGE_EN_FR.get(term + "s")
            if mapped and mapped != term:
                qtokens.append(_fold(mapped))
        qtokens = list(dict.fromkeys(qtokens))
        scored = []
        for i, counter in enumerate(self.terms):
            length = sum(counter.values())
            score = 0.0
            for term in qtokens:
                tf = counter.get(term, 0)
                if not tf:
                    continue
                denom = tf + 1.2 * (1 - 0.75 + 0.75 * length / self.avgdl)
                score += self.idf.get(term, 0.0) * (tf * 2.2) / denom
            # Bonus de titre, non normalisé par la longueur : la fiche qui
            # porte le nom demandé passe devant un extrait qui le cite. Les
            # termes génériques (« hôpital », « cameroun ») n'ouvrent pas droit
            # au bonus : sinon la fiche de Yaoundé remonte sur une question
            # portant sur Douala.
            for term in qtokens:
                if term in _GENERIC_HEADING_TERMS:
                    continue
                if term in self.headings[i]:
                    score += 2.0 * self.idf.get(term, 0.0)
            if score > 0:
                scored.append((score, i))
        scored.sort(reverse=True)
        # Priorité au domaine nommé (hôpitaux, pharmacies, mutuelles), sauf si
        # la question porte aussi sur une règle de paiement ou de gouvernance.
        qset = set(qtokens)
        entity_present = bool(qset & _ENTITY_TERMS)
        if entity_present or not (qset & _GOVERNANCE_QUERY_TERMS):
            wanted = {
                path for path, terms in DOMAIN_TERMS.items() if qset & terms
            }
            if wanted:
                domain_scored = [
                    (score, i) for score, i in scored
                    if any(path in self.docs[i]["source"] for path in wanted)
                ]
                if domain_scored:
                    scored = domain_scored
        # Si la question nomme une ville, on écarte les fiches qui ne la
        # mentionnent pas : cela évite qu'un hôpital d'une autre ville soit
        # cité par erreur, tout en gardant la fiche d'ensemble qui liste les
        # établissements et leur localisation.
        city_terms = [term for term in qtokens if term in CITY_TERMS]
        if city_terms:
            single_city = []
            multi_city = []
            for score, i in scored:
                doc_terms = set(self.terms[i]) | self.headings[i]
                hits = {term for term in CITY_TERMS if term in doc_terms}
                if not (hits & set(city_terms)):
                    continue
                if len(hits) == 1:
                    single_city.append((score, i))
                else:
                    multi_city.append((score, i))
            # Une fiche d'ensemble qui liste plusieurs villes brouille une
            # question ciblée : on la garde seulement si aucune fiche de la
            # ville demandée n'est disponible.
            if single_city:
                scored = single_city
            elif multi_city:
                scored = multi_city
        return [
            {**self.docs[i], "score": round(score, 4)}
            for score, i in scored[:max(1, min(top_k, 6))]
        ]


def _sha256_file(path: Path, chunk_size: int = 4 * 1024 * 1024) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(chunk_size), b""):
            digest.update(block)
    return digest.hexdigest()


def _qwen_expected_weight() -> dict:
    """Empreinte de référence du modèle de base (installée par scripts/)."""
    try:
        manifest = json.loads(QWEN_MANIFEST.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    for entry in manifest.get("expected", []):
        if entry.get("canonicalName") == "model.safetensors":
            return entry
    return {}


_BASE_CHECK_LOCK = threading.Lock()
_BASE_CHECK = {"done": False, "ok": True, "detail": {}}


def _verify_base_model() -> dict:
    """Vérifie la taille (et par défaut le SHA-256) du modèle de base.

    Un fichier qui ne correspond pas au manifeste n'est jamais chargé. Le
    résultat est mis en cache : le hash d'1 Go n'est calculé qu'une fois.
    """
    with _BASE_CHECK_LOCK:
        if _BASE_CHECK["done"]:
            if not _BASE_CHECK["ok"]:
                raise RuntimeError(_BASE_CHECK["detail"].get("error") or "base model verification failed")
            return dict(_BASE_CHECK["detail"])

        weight = LLM_DIR / "model.safetensors"
        detail = {"size": weight.stat().st_size, "sha256": None, "verified": False}
        expected = _qwen_expected_weight()
        if not expected:
            detail["status"] = "reference manifest unavailable; size checked only"
        else:
            if detail["size"] != int(expected.get("size", -1)):
                detail["error"] = (
                    "base model size mismatch: %d bytes (expected %s)"
                    % (detail["size"], expected.get("size"))
                )
                _BASE_CHECK.update(done=True, ok=False, detail=detail)
                raise RuntimeError(detail["error"])
            if os.environ.get("IDM_LLM_VERIFY_BASE", "1") != "0":
                actual = _sha256_file(weight)
                detail["sha256"] = actual
                if actual != expected.get("sha256"):
                    detail["error"] = (
                        "base model SHA-256 mismatch: %s (expected %s)"
                        % (actual, expected.get("sha256"))
                    )
                    _BASE_CHECK.update(done=True, ok=False, detail=detail)
                    raise RuntimeError(detail["error"])
                detail["verified"] = True
            else:
                detail["sha256"] = expected.get("sha256")
                detail["status"] = "SHA-256 check disabled by IDM_LLM_VERIFY_BASE=0"
        _BASE_CHECK.update(done=True, ok=True, detail=detail)
        return dict(detail)


def _load_adapter_manifest(directory: Path):
    """Retourne (manifeste, chemin adaptateur, erreur). Aucun fichier non vérifié."""
    if not ADAPTER_ENABLED:
        return None, None, "LoRA adapter disabled (IDM_LLM_ADAPTER=0)"
    manifest_path = directory / "adapter-manifest.json"
    adapter_path = directory / "adapter.safetensors"
    if not manifest_path.is_file() or not adapter_path.is_file():
        return None, None, "no LoRA adapter installed"
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None, None, "LoRA adapter manifest unreadable"
    if manifest.get("schema") != ADAPTER_SCHEMA or manifest.get("kind") != "lora":
        return None, None, "LoRA adapter manifest schema mismatch"
    base = manifest.get("base") or {}
    if base.get("name") and base.get("name") != LLM_MODEL_NAME:
        return None, None, "LoRA adapter targets another base model"
    if base.get("size") and int(base["size"]) != (LLM_DIR / "model.safetensors").stat().st_size:
        return None, None, "LoRA adapter base size mismatch"
    entry = manifest.get("adapter") or {}
    size = adapter_path.stat().st_size
    if int(entry.get("size", -1)) != size:
        return None, None, "LoRA adapter size mismatch (not applied)"
    digest = _sha256_file(adapter_path)
    if digest != entry.get("sha256"):
        return None, None, "LoRA adapter SHA-256 mismatch (not applied)"
    hyper = manifest.get("hyperparameters") or {}
    try:
        rank = int(hyper.get("rank"))
        alpha = int(hyper.get("alpha"))
        layers = int(hyper.get("adaptedLayers"))
        first = hyper.get("firstAdaptedLayer")
        first = int(first) if first is not None else None
        targets = tuple(hyper.get("targets") or ("q_proj", "v_proj"))
    except (TypeError, ValueError):
        return None, None, "LoRA adapter hyperparameters invalid"
    if rank <= 0 or layers <= 0 or any(t not in ("q_proj", "v_proj") for t in targets):
        return None, None, "LoRA adapter hyperparameters unsupported"
    return manifest, adapter_path, None


class LocalLLM:
    """LLM local Qwen2.5-Instruct + adaptateur LoRA optionnel, inférence sérialisée."""

    def __init__(self, path: Path, adapter_dir: Path | None = None):
        import torch
        from transformers import AutoModelForCausalLM, AutoTokenizer

        self.torch = torch
        self._model_cls = AutoModelForCausalLM
        self.path = path
        self.adapter = {"active": False, "status": "no LoRA adapter installed"}
        self.base_check = _verify_base_model()
        self.tokenizer = AutoTokenizer.from_pretrained(str(path), local_files_only=True)
        self.model = self._load_base()
        self.model.eval()
        if self.tokenizer.pad_token_id is None:
            self.tokenizer.pad_token = self.tokenizer.eos_token
        if adapter_dir is not None:
            self._apply_adapter(Path(adapter_dir))

    def _load_base(self):
        try:
            return self._model_cls.from_pretrained(
                str(self.path),
                local_files_only=True,
                torch_dtype=self.torch.float32,
                low_cpu_mem_usage=True,
            )
        except TypeError:
            return self._model_cls.from_pretrained(
                str(self.path),
                local_files_only=True,
                torch_dtype=self.torch.float32,
            )

    def _apply_adapter(self, directory: Path) -> None:
        manifest, adapter_path, error = _load_adapter_manifest(directory)
        if error:
            if error != "no LoRA adapter installed":
                self.adapter = {"active": False, "status": error}
            return
        try:
            from lora import inject_lora, merge_lora
            from safetensors.torch import load_file

            hyper = manifest["hyperparameters"]
            attached, _trainable, start = inject_lora(
                self.model,
                int(hyper["adaptedLayers"]),
                int(hyper["rank"]),
                int(hyper["alpha"]),
                float(hyper.get("dropout") or 0.0),
                tuple(hyper.get("targets") or ("q_proj", "v_proj")),
                first_layer=int(hyper["firstAdaptedLayer"]) if hyper.get("firstAdaptedLayer") is not None else None,
            )
            state = load_file(str(adapter_path))
            for name, wrapper in attached:
                a = state.get(name + ".lora_A")
                b = state.get(name + ".lora_B")
                if a is None or b is None:
                    raise ValueError("missing LoRA tensor for %s" % name)
                if tuple(a.shape) != tuple(wrapper.lora_A.shape) or tuple(b.shape) != tuple(wrapper.lora_B.shape):
                    raise ValueError("LoRA tensor shape mismatch for %s" % name)
                wrapper.lora_A.data.copy_(a.to(wrapper.lora_A.dtype))
                wrapper.lora_B.data.copy_(b.to(wrapper.lora_B.dtype))
            merge_lora(self.model, attached)
            self.model.eval()
            metrics = manifest.get("metrics") or {}
            self.adapter = {
                "active": True,
                "tag": manifest.get("tag") or "lora",
                "sha256": (manifest.get("adapter") or {}).get("sha256"),
                "trainedAt": manifest.get("createdAt"),
                "examples": (manifest.get("dataset") or {}).get("examples"),
                "finalLoss": metrics.get("finalLoss"),
                "evalLossBefore": metrics.get("evalLossBefore"),
                "evalLossAfter": metrics.get("evalLossAfter"),
                "rank": int(hyper["rank"]),
                "alpha": int(hyper["alpha"]),
                "layers": int(hyper["adaptedLayers"]),
                "firstLayer": start,
                "status": "LoRA adapter verified (SHA-256) and merged into base weights",
            }
        except Exception as exc:  # adaptateur corrompu : on repart du modèle de base
            self.model = self._load_base()
            self.model.eval()
            self.adapter = {
                "active": False,
                "status": "LoRA adapter ignored (%s); base model used" % type(exc).__name__,
            }

    def generate(self, prompt: str, max_new_tokens: int = 160) -> str:
        with _GENERATION_LOCK:
            encoded = self.tokenizer(
                prompt,
                return_tensors="pt",
                truncation=True,
                max_length=2048,
            )
            with self.torch.no_grad():
                output = self.model.generate(
                    **encoded,
                    max_new_tokens=max_new_tokens,
                    do_sample=False,
                    pad_token_id=self.tokenizer.pad_token_id,
                    eos_token_id=self.tokenizer.eos_token_id,
                )
            generated = output[0][encoded["input_ids"].shape[1]:]
            text = self.tokenizer.decode(generated, skip_special_tokens=True)
        return _clean(text)


def _clean(text: str) -> str:
    text = str(text or "").strip()
    text = re.sub(r"^(assistant|answer|réponse|reponse)\s*:\s*", "", text, flags=re.I)
    text = re.sub(r"\n\s*\n\s*\n+", "\n\n", text)
    return text.strip()


# Mots-outils courts ignorés dans le contrôle d'ancrage.
_GROUND_RE = re.compile(r"[\wÀ-ÿ]{5,}", re.UNICODE)
_FILE_PATH_RE = re.compile(r"[\w-]+(?:/[\w.-]+)+\.(?:js|md|py|sql|json)\b|[\w-]+\.(?:js|md|py|sql|json)\b", re.I)
# Listes numérotées : le petit modèle en produit parfois de tronquées ou
# fausses (un hôpital de Yaoundé présenté comme étant à Douala). La consigne
# demande du texte simple ; une liste numérotée déclenche le repli extractif.
_NUMBERED_LIST_RE = re.compile(r"(?m)^\s*\d{1,2}\s*[.)](?:\s|$)")
_LONE_NUMBER_RE = re.compile(r"(?m)^\s*\d{1,2}\s*[.)]\s*$")
# Modalités sensibles : si le modèle les mentionne sans qu'elles figurent dans
# les extraits, la phrase est inventée (carte, numéro de compte, formulaire…).
_SENSITIVE_TERMS = (
    "numéro", "carte", "visa", "mastercard", "formulaire", "espèces", "chèque",
    "iban", "rib", "code secret", "mot de passe", "compte bancaire",
)
# Contradictions avec la gouvernance documentée : le validateur ne paie jamais,
# la caisse seule exécute, et aucun espèces n'est versé au patient.
_GOVERNANCE_VIOLATIONS = (
    re.compile(r"(?:paiement|décaissement|exécut\w+)[^.]{0,60}\bpar\s+(?:le\s+|la\s+)?(?:validateur|médecin|patient)\b", re.I),
    re.compile(r"\b(?:validateur|médecin|patient)\b[^.]{0,40}\b(?:exécute|décaiss\w*|paie)\b[^.]{0,30}\bpaiement\b", re.I),
    re.compile(r"\b(?:vers\w+|pay\w+|remis\w+|donn\w+|distribu\w+)\b[^.]{0,40}\b(?:espèces|cash|numéraire)\b[^.]{0,30}\bpatient\b", re.I),
    re.compile(r"\b(?:espèces|cash|numéraire)\b[^.]{0,30}\b(?:vers\w+|pay\w+|remis\w+|donn\w+)\b[^.]{0,30}\bpatient\b", re.I),
    # Nier la règle du paiement direct au prestataire contredit la gouvernance
    # documentée (ex. « direct payment to the provider is not allowed »).
    re.compile(r"(?:paiement|règlement|décaissement)\s+direct[^.]{0,60}\b(?:n'est|n’est|nest)\s+pas\b[^.]{0,30}\b(?:autoris\w+|permis\w*|possible|effectu\w+)", re.I),
    re.compile(r"(?:paiement|règlement|décaissement)\s+direct[^.]{0,40}\b(?:interdit\w*|prohib\w+|impossible)", re.I),
    re.compile(r"\b(?:interdit|prohib\w+)[^.]{0,40}\b(?:paiement|payer|régler)\s+direct", re.I),
    re.compile(r"direct\s+payment[^.]{0,60}\b(?:is\s+not|isn't|isn’t|not)\b[^.]{0,25}\b(?:allowed|permitted|possible|authorized|authorised|accepted)", re.I),
    re.compile(r"direct\s+payment[^.]{0,60}\b(?:prohibited|forbidden|disallowed|impossible)", re.I),
    re.compile(r"\b(?:prohibited|forbidden|disallowed)[^.]{0,40}\bdirect\s+payment", re.I),
    # Inversion du sens : « les hôpitaux sont payés par l'établissement » fait
    # du prestataire le payeur. La règle documentée est l'inverse : la caisse
    # paie directement l'établissement prestataire.
    re.compile(r"\b(?:hôpitaux|hopitaux|établissements?|prestataires?)\b[^.]{0,40}\b(?:pay\w+|rémunér\w+)\b[^.]{0,30}\bpar\s+(?:l[ae'’]?\s*)?(?:établissement|prestataire|hôpital)", re.I),
    re.compile(r"\bhospitals?\b[^.]{0,40}\b(?:paid|reimbursed)\b[^.]{0,30}\bby\s+(?:the\s+)?(?:provider|hospital|facility)", re.I),
)
# Contradictions géographiques repérées dans la documentation de référence :
# Laquintinie est à Douala ; le CHU et l'Hôpital Central sont à Yaoundé ; le
# CHR est à Bafoussam. Une phrase qui les déplace est rejetée.
_GEOGRAPHIC_VIOLATIONS = (
    re.compile(r"laquintinie[^.]{0,90}\byaound", re.I),
    re.compile(r"\byaound[^.]{0,90}\blaquintinie", re.I),
    re.compile(r"(?:chu\s+(?:de\s+)?yaound|hôpital\s+central\s+de\s+yaound|\bhcy\b)[^.]{0,90}\bdouala", re.I),
    re.compile(r"\bdouala[^.]{0,90}(?:chu\s+(?:de\s+)?yaound|hôpital\s+central\s+de\s+yaound|\bhcy\b)", re.I),
    re.compile(r"\bbafoussam[^.]{0,90}\b(?:yaound|douala)", re.I),
    re.compile(r"(?:chu\s+(?:de\s+)?yaound|hôpital\s+central\s+de\s+yaound)[^.]{0,90}\bbafoussam", re.I),
)
_NOT_GROUNDED_FR = "Information non disponible dans la documentation locale."
_NOT_GROUNDED_EN = "Information not available in the local documentation."

# Invite système et consignes partagées entre l'inférence (`/ask`) et le
# fine-tuning local (`ai/train_llm.py`) : le modèle entraîné voit exactement le
# même cadre qu'à l'exécution.
SYSTEM_PROMPT = (
    "Tu es l'assistant documentaire local d'IDIMEPS-Santé. Tu es purement consultatif. "
    "Tu ne valides aucune demande, tu n'autorises aucun paiement et tu ne donnes pas d'avis médical. "
    "Tu ne réponds qu'à partir des extraits fournis et tu n'inventes jamais une règle. "
    "Rappel de gouvernance : le service caisse est le seul exécutant du paiement direct ; "
    "le médecin référent valide le bien-fondé médical ; le paiement va toujours à l'établissement partenaire, jamais en espèces au patient."
)
INSTRUCTION_FR = (
    "Réponds en français, en texte simple (sans markdown, sans liste, sans nom de fichier), en 3 phrases maximum, uniquement à partir des extraits. "
    "N'invente aucun détail absent des extraits (aucune carte bancaire, aucun numéro, aucun formulaire, aucune espèce, aucun montant non cité). "
    "Si l'information n'y figure pas, dis exactement : Information non disponible dans la documentation locale. "
    "Cite les extraits pertinents avec [S1], [S2], etc. Ne donne aucun ordre de paiement ni avis médical."
)
INSTRUCTION_EN = (
    "Answer in English, in plain text (no markdown, no list, no file name), in at most 3 sentences, using only the excerpts. "
    "Invent no detail absent from the excerpts (no bank card, number, form, cash or unquoted amount). "
    "If the information is not there, say exactly: Information not available in the local documentation. "
    "Cite relevant excerpts with [S1], [S2], etc. Never issue a payment order or medical advice."
)


def build_ask_prompt(instruction: str, context: str, question: str, examples: str = "") -> str:
    """Construit le prompt `/ask` (même format à l'entraînement et à l'inférence)."""
    return (
        "<|im_start|>system\n"
        + SYSTEM_PROMPT + "\n"
        "<|im_end|>\n"
        "<|im_start|>user\n"
        + instruction
        + (("\n\n" + examples) if examples else "")
        + "\n\nEXTRAITS:\n" + context
        + "\n\nQUESTION: " + question + "\n"
        "<|im_end|>\n"
        "<|im_start|>assistant\n"
    )


# Attributs chiffrés que les fiches ne reproduisent volontairement pas (tarifs,
# honoraires). Si la question les demande et qu'aucun extrait ne cite de montant
# en devise, on refuse au lieu de laisser le petit modèle inventer un prix.
_PRICE_TERMS = (
    "tarif", "tarifs", "prix", "coût", "coûts", "cout", "couts",
    "honoraires", "montant", "montants", "fee", "fees", "price", "prices",
    "cost", "costs", "amount", "amounts",
)
_PRICE_VALUE_RE = re.compile(
    r"(?i)(?:\d[\d\s.,]{2,}\s*(?:XAF|FCFA|francs?|fcfa|€|\$)|"
    r"(?:XAF|FCFA|francs?|fcfa)\s*\d[\d\s.,]{2,})"
)


# Phrases de documentation décrivant le service lui-même (index, extraits, RAG).
# Elles ne répondent pas à une question métier et ne doivent pas fuiter dans le
# repli extractif.
_META_DOC_RE = re.compile(
    r"(?i)\b(?:extraits?|index|rag\b|bm25|documentation locale|"
    r"fiche correspondante|assistant documentaire|repli extractif)\b"
)

_CONTACT_QUESTION_RE = re.compile(
    r"(?i)\b(?:contact|contacts|t[ée]l[ée]phone|adresse|courriel|joindre|"
    r"num[ée]ro|phone|email|address)\b"
)


def _wants_contact(question: str) -> bool:
    return bool(_CONTACT_QUESTION_RE.search(str(question or "")))


def _requests_absent_price(question: str, snippets: list[dict]) -> bool:
    lowered = str(question or "").lower()
    if not any(term in lowered for term in _PRICE_TERMS):
        return False
    for snippet in snippets:
        if _PRICE_VALUE_RE.search(str(snippet.get("text", ""))):
            return False
    return True

# Exemples de style injectés dans /ask lorsque les extraits proviennent des
# fiches publiques (hôpitaux, pharmacies, mutuelles). Ils montrent au petit
# modèle comment rester factuel, répondre dans la bonne langue et refuser une
# information absente. Ils ne remplacent jamais les extraits.
_EXAMPLES_FR = {
    "hospitals": (
        "Q: Quels hôpitaux se trouvent à Yaoundé ?\n"
        "R: Le CHU Yaoundé et l'Hôpital Central de Yaoundé se trouvent à Yaoundé.\n"
        "Q: Où se trouve l'Hôpital Laquintinie ?\n"
        "R: L'Hôpital Laquintinie se trouve à Douala.\n"
        "Q: Quels hôpitaux publics sont documentés au Cameroun ?\n"
        "R: Les fiches documentent le CHU Yaoundé, l'Hôpital Central de Yaoundé, l'Hôpital Laquintinie de Douala et le CHR de Bafoussam.\n"
        "Q: Quel est le tarif d'une consultation au CHU ?\n"
        "R: Information non disponible dans la documentation locale."
    ),
    "pharmacies": (
        "Q: Comment vérifier un pharmacien au Cameroun ?\n"
        "R: Le Tableau de l'Ordre national, publié par l'ONPC, permet de vérifier qu'un pharmacien est inscrit et que sa situation est à jour.\n"
        "Q: Quel est le rôle de la CENAME ?\n"
        "R: La CENAME assure l'approvisionnement public en médicaments et consommables médicaux essentiels."
    ),
    "mutuelles": (
        "Q: Qu'est-ce que l'UMUSACOL ?\n"
        "R: L'UMUSACOL fédère les mutuelles de santé communautaire de la région du Littoral.\n"
        "Q: Quelles sont les garanties et les cotisations de l'UMUSACOL ?\n"
        "R: Information non disponible dans la documentation locale."
    ),
    "recommendations": (
        "Q: Quelles recommandations IA sont intégrées au modèle ?\n"
        "R: Le modèle utilise le RAG local, les embeddings locaux, un LoRA vérifié, des alertes d'anomalies, l'extraction/OCR, la traduction brouillon, la transcription vocale et le NLI, avec validation humaine [S1].\n"
        "Q: L'IA peut-elle approuver un paiement ?\n"
        "R: Non. L'IA est consultative : un humain approuve et seule la caisse exécute le paiement direct au prestataire [S1].\n"
        "Q: Les traductions locales sont-elles officielles ?\n"
        "R: Non. Elles sont des brouillons non validés ; une validation par locuteur natif est requise [S1]."
    ),
}
_EXAMPLES_EN = {
    "hospitals": (
        "Q: Which hospitals are in Douala?\n"
        "A: Laquintinie Hospital is located in Douala.\n"
        "Q: Which hospitals are in Yaounde?\n"
        "A: The Yaounde University Hospital and the Yaounde Central Hospital are located in Yaounde.\n"
        "Q: Which public hospitals are documented in Cameroon?\n"
        "A: The fiches cover the Yaounde University Hospital, the Yaounde Central Hospital, Laquintinie Hospital in Douala and the Bafoussam Regional Hospital.\n"
        "Q: What is the consultation fee at the CHU?\n"
        "A: Information not available in the local documentation."
    ),
    "pharmacies": (
        "Q: How can a pharmacist be verified in Cameroon?\n"
        "A: The national Order's register, published by the ONPC, shows whether a pharmacist is registered and up to date.\n"
        "Q: What is the role of CENAME?\n"
        "A: CENAME supplies essential medicines and medical consumables to public health facilities."
    ),
    "mutuelles": (
        "Q: What is UMUSACOL?\n"
        "A: UMUSACOL is the umbrella organisation of community health mutuals in the Littoral region.\n"
        "Q: What are UMUSACOL's guarantees and contributions?\n"
        "A: Information not available in the local documentation."
    ),
    "recommendations": (
        "Q: Which AI recommendations are integrated into the model?\n"
        "A: The model uses local RAG, local embeddings, a verified LoRA adapter, anomaly alerts, invoice extraction/OCR, draft translation, speech-to-text and NLI, with human validation [S1].\n"
        "Q: Can the AI approve a payment?\n"
        "A: No. The AI is advisory only: a human approves and only the cashier executes the direct payment to the provider [S1].\n"
        "Q: Are the local translations official?\n"
        "A: No. They are unvalidated drafts; native-speaker validation is required [S1]."
    ),
}


def _fewshot_examples(snippets: list[dict], language: str) -> str:
    # Seuls les deux premiers extraits déterminent le domaine : les extraits
    # plus lointains peuvent appartenir à une autre fiche (une mutuelle citée
    # parce qu'elle mentionne Douala, par exemple) et brouilleraient le modèle.
    sources = " ".join(str(item.get("source", "")) for item in snippets[:2])
    table = _EXAMPLES_EN if language == "en" else _EXAMPLES_FR
    blocks = []
    if "hospitals-cameroun" in sources:
        blocks.append(table["hospitals"])
    if "pharmacies-cameroun" in sources:
        blocks.append(table["pharmacies"])
    if "mutuelles-cameroun" in sources:
        blocks.append(table["mutuelles"])
    if "ai-recommendations" in sources:
        blocks.append(table["recommendations"])
    if not blocks:
        return ""
    header = (
        "EXAMPLES OF EXPECTED STYLE (do not copy an answer unless the excerpts support it):\n"
        if language == "en" else
        "EXEMPLES DE STYLE ATTENDU (ne pas recopier une réponse si les extraits ne la soutiennent pas) :\n"
    )
    return header + "\n\n".join(blocks)

# Marqueurs suffisamment spécifiques au français pour détecter une réponse
# générée dans la mauvaise langue (le modèle 0,5 B bascule parfois en français
# malgré la consigne « answer in English »).
_FRENCH_STRONG = re.compile(r"\b(?:selon|aucun|aucune|dans|pour|avec|être|cette|aux)\b", re.I)
_FRENCH_WEAK = re.compile(r"\b(?:est|sont|une|des|du|au)\b", re.I)


def _looks_french(text: str) -> bool:
    if re.search(r"[àâçéèêëîïôûùüÿœ]", text, re.I):
        return True
    if _FRENCH_STRONG.search(str(text)):
        return True
    return len(_FRENCH_WEAK.findall(str(text).lower())) >= 2


def _content_words(text: str, bridge: bool = False) -> set[str]:
    words = {_fold(w) for w in _GROUND_RE.findall(str(text).lower()) if w not in STOPWORDS}
    if bridge:
        words = {_fold(BRIDGE_EN_FR.get(w, w)) for w in words}
    return words


def _strip_markdown(text: str) -> str:
    text = re.sub(r"\*\*(.+?)\*\*", r"\1", text)
    text = re.sub(r"__(.+?)__", r"\1", text)
    text = re.sub(r"`([^`]*)`", r"\1", text)
    text = re.sub(r"(?m)^\s{0,3}#{1,6}\s*", "", text)
    text = re.sub(r"(?m)^\s*[-*•]\s+", "", text)
    # Balises orphelines laissées par une génération tronquée.
    text = text.replace("**", "").replace("__", "")
    return text


def _ground(answer: str, context: str, lang: str, question: str = "", enforce_lang: bool = False) -> str:
    """Filtre les phrases non ancrées dans les extraits.

    Un petit modèle (0,5 B) peut inventer des modalités (carte bancaire, numéro,
    formulaire) absentes des sources. On retire toute phrase dont les mots
    porteurs ne figurent pas suffisamment dans les extraits. Si plus rien ne
    reste, on renvoie le message « information non disponible », conformément à
    la consigne du projet : ne jamais présenter une règle inventée.

    Les réponses anglaises sont recoupées via le pont lexical FR/EN, sinon leur
    vocabulaire ne recouvrirait jamais des extraits francophones.
    """
    english = str(lang).lower().startswith("en")
    answer = _clean(answer)
    if not answer:
        return answer
    # Le modèle recopie parfois un bloc de sources (noms de fichiers, listes de
    # règles). Ce n'est pas une réponse : on le refuse explicitement.
    if _FILE_PATH_RE.search(answer):
        return _NOT_GROUNDED_EN if english else _NOT_GROUNDED_FR
    if _LONE_NUMBER_RE.search(answer) or len(_NUMBERED_LIST_RE.findall(answer)) >= 2:
        return _NOT_GROUNDED_EN if english else _NOT_GROUNDED_FR
    answer = _strip_markdown(answer).strip()
    if not answer:
        return _NOT_GROUNDED_EN if english else _NOT_GROUNDED_FR
    known = _content_words(context) | _content_words(question)
    if not known:
        return answer
    context_lower = context.lower()
    threshold = 0.22 if english else 0.30
    kept = []
    for sentence in re.split(r"(?<=[.!?])\s+", answer):
        lowered = sentence.lower()
        # Une consigne « answer in English » n'est pas toujours suivie par le
        # petit modèle : on écarte les phrases françaises pour forcer le repli
        # extractif (préfixe anglais explicite) plutôt que d'afficher du français.
        if enforce_lang and english and _looks_french(sentence):
            continue
        if any(term in lowered and term not in context_lower for term in _SENSITIVE_TERMS):
            continue
        if any(pattern.search(lowered) for pattern in _GOVERNANCE_VIOLATIONS):
            continue
        if any(pattern.search(lowered) for pattern in _GEOGRAPHIC_VIOLATIONS):
            continue
        words = _content_words(sentence, bridge=True)
        if len(words) < 3:
            kept.append(sentence)
            continue
        overlap = len(words & known) / len(words)
        if overlap >= threshold:
            kept.append(sentence)
    result = " ".join(kept).strip()
    # Une génération coupée par la limite de tokens ne doit pas se terminer au
    # milieu d'un mot : on coupe à la dernière ponctuation forte.
    if result and result[-1] not in ".!?])":
        cut = max(result.rfind("."), result.rfind("!"), result.rfind("?"))
        if cut >= 20:
            result = result[:cut + 1].strip()
    if len(result) < 12:
        return _NOT_GROUNDED_EN if english else _NOT_GROUNDED_FR
    return result


def _extract(question: str, snippets: list[dict], lang: str) -> str:
    """Réponse extractive de secours : phrases des extraits qui recoupent la question.

    Utilisée quand le LLM est indisponible ou que sa sortie est filtrée. Elle ne
    reformule rien et garantit qu'aucune règle inventée n'est présentée.
    """
    qtokens = set()
    for word in _content_words(question):
        term = _fold(BRIDGE_EN_FR.get(word, word))
        qtokens.add(term)
        qtokens.add(SYNONYMES_FR.get(term, term))
    if not qtokens:
        return ""
    wants_contact = _wants_contact(question)
    # Une question de coordonnées attend la ligne de contact de l'établissement :
    # ses mots (adresse, courriel, standard) ne recoupent pas forcément la
    # question, on les ajoute au score uniquement dans ce cas.
    if wants_contact:
        qtokens |= {
            "contact", "téléphone", "telephone", "courriel", "adresse",
            "numéro", "numero", "standard", "urgence", "urgences",
            "joindre", "email", "phone", "address",
        }
        # On ne lit que le meilleur extrait pour ne pas mélanger les numéros de
        # deux hôpitaux différents.
        snippets = snippets[:1]
    # Une question qui nomme une seule entité (« UMUSACOL ») n'a qu'un terme
    # distinctif : exiger deux recoupements viderait le repli extractif. Avec
    # deux termes ou plus, on exige deux recoupements pour éviter les phrases
    # qui ne partagent qu'un mot générique.
    min_score = 1 if len(qtokens) == 1 else 2
    has_city = any(term in CITY_TERMS for term in qtokens)
    # Une question d'entité (« UMUSACOL ») attend une définition, pas une
    # liste ; une question de ville attend les établissements de cette ville.
    max_items = 1 if len(qtokens) == 1 else (2 if has_city else 3)
    if wants_contact:
        max_items = 2
    candidates = []
    for snippet in snippets:
        heading = _strip_markdown(snippet.get("source", "").split(" · ")[-1]).strip()
        heading_terms = set(_tokens(heading)) - _GENERIC_HEADING_TERMS
        bonus = 1 if qtokens & heading_terms else 0
        scored = []
        for pos, sentence in enumerate(re.split(r"(?<=[.!?])\s+|\n+", snippet.get("text", ""))):
            sentence = _strip_markdown(sentence).strip()
            sentence = re.sub(r"^[\s\-–—*•]+", "", sentence).strip()
            sentence = re.sub(r"\s+", " ", sentence)
            if not (30 <= len(sentence) <= 400):
                continue
            if sentence == heading:
                continue
            # Une ligne de titre ou un fragment sans ponctuation finale n'est
            # pas une phrase de réponse.
            if sentence[-1] not in ".!?":
                continue
            # La mention « Source : » cite la provenance ; ce n'est pas une
            # information de contact, même quand la question porte sur les
            # coordonnées.
            if re.match(r"(?i)^source\s*:", sentence):
                continue
            if _META_DOC_RE.search(sentence):
                continue
            # Fragment issu du chevauchement entre deux extraits : il commence
            # au milieu d'un mot et n'est pas une phrase présentable.
            if sentence[:1].islower():
                continue
            # Les lignes de contact ne répondent pas à « qu'est-ce que… » :
            # on ne les garde que si la question porte explicitement dessus.
            if not wants_contact and (
                "http://" in sentence or "https://" in sentence
                or re.search(r"\+\d{2,3}[\s\d]{6,}", sentence)
                or re.search(r"(?i)\b(?:courriel|t[ée]l[ée]phone)\b", sentence)
            ):
                continue
            score = len(_content_words(sentence, bridge=True) & qtokens) + bonus
            if wants_contact and re.search(
                r"(?:\+\d{2,3}[\s\d]{6,}|\S+@\S+|https?://|\badresse\b)", sentence
            ):
                score += 2
            if score >= min_score:
                scored.append((score, pos, sentence))
        if scored:
            scored.sort(key=lambda item: (-item[0], item[1]))
            # Une question de coordonnées a souvent besoin de deux lignes
            # (adresse et numéros) du même extrait.
            candidates.extend(scored[:2] if wants_contact else scored[:1])
    if not candidates:
        return ""
    candidates.sort(key=lambda item: (-item[0], item[1]))
    items: list[str] = []
    for score, pos, sentence in candidates:
        if sentence in items:
            continue
        if items and sum(len(item) for item in items) + len(sentence) > 520:
            continue
        items.append(sentence)
        if len(items) >= max_items:
            break
    if not items:
        return ""
    prefix = (
        "According to the local documentation (French source): "
        if str(lang).lower().startswith("en") else
        "Selon la documentation locale : "
    )
    return prefix + " ".join(items)



def _files_present() -> bool:
    return (LLM_DIR / "config.json").is_file() and (LLM_DIR / "model.safetensors").is_file()


def _load_llm():
    if not _files_present():
        return None, "no local LLM in ai/models/llm (documentary Q&A unavailable)"
    try:
        llm = LocalLLM(LLM_DIR, ADAPTER_DIR)
        if llm.adapter.get("active"):
            status = "local Qwen2.5-Instruct LLM loaded with LoRA adapter %s" % llm.adapter.get("tag")
        else:
            status = "local Qwen2.5-Instruct LLM loaded"
            detail = llm.adapter.get("status") or ""
            if detail and detail != "no LoRA adapter installed":
                status += " (%s)" % detail
        return llm, status
    except Exception as exc:  # pragma: no cover - dépend de l'environnement local
        return None, "local LLM load failed (%s)" % type(exc).__name__


class RAGService:
    """Retrieval local + LLM local, chargé à la première demande seulement."""

    def __init__(self):
        self.kb = KnowledgeBase()
        self._llm = None
        self._llm_checked = False
        self._llm_error = None
        self._llm_status = "local LLM not loaded yet"

    def _ensure_llm(self):
        if self._llm_checked:
            return self._llm
        with _LLM_LOAD_LOCK:
            if self._llm_checked:
                return self._llm
            self._llm_checked = True
            if not _files_present():
                self._llm_status = "no local LLM in ai/models/llm (documentary Q&A unavailable)"
                return None
            llm, status = _load_llm()
            self._llm = llm
            self._llm_status = status
            if llm is None:
                self._llm_error = status
            return llm

    def model_info(self) -> dict:
        present = _files_present()
        loaded = self._llm is not None
        adapter = {"active": False, "status": "no LoRA adapter installed"}
        if loaded:
            adapter = self._llm.adapter
            mode = "local-llm-rag+lora" if adapter.get("active") else "local-llm-rag"
            status = self._llm_status
        elif present:
            mode = "local-llm-rag-ready"
            status = (self._llm_status if self._llm_checked
                      else "local LLM files present; loaded on first request")
            if not ADAPTER_ENABLED:
                adapter = {"active": False, "status": "LoRA adapter disabled (IDM_LLM_ADAPTER=0)"}
            elif (ADAPTER_DIR / "adapter-manifest.json").is_file():
                adapter = {"active": False, "status": "LoRA adapter installed; verified and merged on load"}
        else:
            mode = "unavailable"
            status = (self._llm_status if self._llm_checked
                      else "no local LLM in ai/models/llm (documentary Q&A unavailable)")
        return {
            "name": LLM_MODEL_NAME,
            "mode": mode,
            "available": present and self._llm_error is None,
            "loaded": loaded,
            "localPath": str(LLM_DIR) if present else None,
            "status": status,
            "baseVerified": (self._llm.base_check.get("verified") if loaded else None),
            "adapter": adapter,
            "documents": len(self.kb.docs),
            "sources": list(SOURCES),
            "integratedRecommendations": [
                "local-rag",
                "local-embeddings-guidance",
                "verified-lora",
                "advisory-anomaly-alerts",
                "invoice-extraction-ocr-guidance",
                "draft-local-translation",
                "draft-speech-to-text",
                "advisory-nli",
                "human-validation",
                "server-managed-trace",
            ],
        }

    @staticmethod
    def _context(snippets: list[dict]) -> str:
        if not snippets:
            return "(aucun extrait pertinent dans la documentation locale)"
        return "\n\n".join(
            "[%s] %s\n%s" % (item["id"], item["source"], item["text"][:1200])
            for item in snippets
        )

    @staticmethod
    def _source_refs(snippets: list[dict]) -> list[dict]:
        return [
            {"id": item["id"], "source": item["source"], "score": item["score"]}
            for item in snippets
        ]

    def answer(self, question: str, lang: str = "fr") -> dict:
        question = str(question or "").strip()[:800]
        snippets = self.kb.retrieve(question, 4)
        llm = self._ensure_llm()
        if not llm:
            return {
                "answer": "" if not question else (
                    "The local LLM is not available. Install the model in ai/models/llm "
                    "before using the documentary assistant."
                    if str(lang).lower().startswith("en") else
                    "Le LLM local n'est pas disponible. Installez le modèle dans "
                    "ai/models/llm avant d'utiliser l'assistant documentaire."
                ),
                "sources": [],
                "available": False,
            }
        language = "en" if str(lang).lower().startswith("en") else "fr"
        if not snippets:
            return {
                "answer": _NOT_GROUNDED_EN if language == "en" else _NOT_GROUNDED_FR,
                "sources": [],
                "available": True,
            }
        if _requests_absent_price(question, snippets):
            return {
                "answer": _NOT_GROUNDED_EN if language == "en" else _NOT_GROUNDED_FR,
                "sources": self._source_refs(snippets),
                "available": True,
            }
        # Les coordonnées sont des faits exacts (numéros, adresses) : on les
        # restitue mot pour mot plutôt que de laisser le petit modèle les
        # reformuler ou les associer aux mauvais horaires.
        if _wants_contact(question):
            extracted = _extract(question, snippets, language)
            if extracted:
                return {
                    "answer": extracted,
                    "sources": self._source_refs(snippets),
                    "available": True,
                }
        instruction = INSTRUCTION_FR if language == "fr" else INSTRUCTION_EN
        context = self._context(snippets)
        examples = _fewshot_examples(snippets, language)
        prompt = build_ask_prompt(instruction, context, question, examples)
        try:
            answer = _ground(llm.generate(prompt, 120), context, language, question, enforce_lang=True)
        except Exception as exc:
            answer = ("Génération indisponible (%s)." if language == "fr" else "Generation unavailable (%s).") % type(exc).__name__
        if not answer.strip() or answer in (_NOT_GROUNDED_FR, _NOT_GROUNDED_EN):
            extracted = _extract(question, snippets, language)
            if extracted:
                answer = extracted
        return {
            "answer": answer,
            "sources": self._source_refs(snippets),
            "available": True,
        }

    def explain(self, facts: dict, lang: str = "fr") -> dict:
        facts = facts if isinstance(facts, dict) else {}
        query = " ".join(
            [str(facts.get("recommendation") or "")]
            + [str(code) for code in (facts.get("reasonCodes") or [])]
            + [str(facts.get("stage") or ""), "paiement direct", "séparation des rôles", "traçabilité"]
        )
        snippets = self.kb.retrieve(query, 3)
        llm = self._ensure_llm()
        if not llm:
            return {"explanation": "", "sources": [], "available": False}
        language = "en" if str(lang).lower().startswith("en") else "fr"
        fact_text = (
            "Score conseil %s/100 ; recommandation %s ; codes motif %s ; contrôles locaux échoués %s."
            % (
                facts.get("score", "?"),
                facts.get("recommendation", "?"),
                ", ".join(facts.get("reasonCodes") or []) or "aucun",
                facts.get("checksFailed", "?"),
            )
            if language == "fr" else
            "Advisory score %s/100; recommendation %s; reason codes %s; failed local checks %s."
            % (
                facts.get("score", "?"),
                facts.get("recommendation", "?"),
                ", ".join(facts.get("reasonCodes") or []) or "none",
                facts.get("checksFailed", "?"),
            )
        )
        instruction = (
            "En texte simple (sans markdown, sans liste, sans nom de fichier), en 3 phrases maximum, explique comment ces faits découlent des règles de démonstration décrites dans les extraits. "
            "Répète que c'est un avis consultatif et qu'une personne doit valider. "
            "N'invente aucune règle et ne décide rien."
            if language == "fr" else
            "In plain text (no markdown, no list, no file name), in at most 3 sentences, explain how these facts follow from the demo rules in the excerpts. "
            "Repeat that this is advisory and a human must validate. "
            "Do not copy section titles or headings from the excerpts and do not number the sentences. "
            "Invent no rule and decide nothing. Write the whole answer in English, even though the excerpts are in French."
        )
        system_prompt = (
            "Assistant consultatif IDIMEPS-Santé. Aucune décision, aucun paiement, aucun avis médical."
            if language == "fr" else
            "Advisory assistant for IDIMEPS-Santé. No decision, no payment, no medical advice. "
            "Write the whole answer in English."
        )
        context = self._context(snippets)
        prompt = (
            "<|im_start|>system\n"
            + system_prompt + "\n"
            "<|im_end|>\n"
            "<|im_start|>user\n"
            + instruction
            + "\n\n" + ("FAITS: " if language == "fr" else "FACTS: ") + fact_text
            + "\n\nEXTRAITS:\n" + context
            + "\n<|im_end|>\n"
            "<|im_start|>assistant\n"
        )
        try:
            explanation = _ground(llm.generate(prompt, 90), context, language, fact_text)
        except Exception as exc:
            explanation = ("Explication indisponible (%s)." if language == "fr" else "Explanation unavailable (%s).") % type(exc).__name__
        if explanation in (_NOT_GROUNDED_FR, _NOT_GROUNDED_EN) or len(explanation.strip()) < 12:
            return {"explanation": "", "sources": [], "available": False}
        return {
            "explanation": explanation,
            "sources": self._source_refs(snippets),
            "available": True,
        }
