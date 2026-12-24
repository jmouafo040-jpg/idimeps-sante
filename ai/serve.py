#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""IDIMEPS-Santé — local advisory HTTP service (stdlib HTTP, local models).

POST /assess   -> advisory score, recommendation, reason codes, alerts, explanation
POST /ask      -> documentary answer grounded in local project sources (RAG + LLM)
GET  /health   -> liveness + classifier/LLM information

The service is READ-ONLY: no database, no payment, no file writes, no network
calls. It never authorizes, approves or pays anything. A human reviews and
approves a request; only the cashier executes the payment.

The deterministic rule engine and the trained NLI classifier keep producing the
score and recommendation. The local Qwen2.5-0.5B-Instruct LLM only explains
those facts and answers questions from the local documentary index.

DRAFT / NON-CLINICAL. No diagnosis text is accepted as input or returned in the
trace. Local-language translations are placeholders pending native validation.
"""

from __future__ import annotations

import os

# Offline by default: never fetch a model at serving time.
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")

import json
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

AI_DIR = Path(__file__).resolve().parent
ADVISORY_DIR = AI_DIR / "models" / "advisory"

# Mode léger (Render Free / faible RAM) : aucun chargement de torch ni du LLM.
# /assess reste opérationnel avec les règles déterministes ; /ask répond 503.
if os.environ.get("IDM_LITE") == "1":
    RAGService = None
    RAG_IMPORT_ERROR = "mode léger (IDM_LITE=1) : LLM/RAG local désactivé"
else:
    try:
        from rag import RAGService
        RAG_IMPORT_ERROR = None
    except Exception as exc:  # pragma: no cover - le service reste utilisable sans RAG
        RAGService = None
        RAG_IMPORT_ERROR = "%s: %s" % (type(exc).__name__, exc)
MODEL_ID = "MoritzLaurer/multilingual-MiniLMv2-L6-mnli-xnli"
HOST = os.environ.get("IDM_AI_HOST", "127.0.0.1")
PORT = int(os.environ.get("IDM_AI_PORT", "4176"))
MAX_BODY_BYTES = 1024 * 1024

DISCLAIMER = (
    "ADVISORY ONLY - this service does not authorize, approve or pay any claim. "
    "It provides no clinical advice. A human must review and approve; only the "
    "cashier may execute payment. Draft rules and draft translations require validation."
)

# Illustrative demo ceilings from server/data/seed-state.json (not official law).
CEILINGS_XAF = {
    "consultation": 50000,
    "hospitalisation": 600000,
    "pharmacie": 120000,
    "laboratoire": 50000,
}
DEFAULT_CEILING = 50000

REASON_CODES = (
    "PREMIUM_RATE", "DIASPORA_RATE", "DIRECT_PAYMENT", "SEPARATION_OF_ROLES",
    "EMERGENCY_REFERRAL", "INVOICE_REQUIRED", "PROVIDER_CONTRACT",
    "DUPLICATE_REQUEST", "EXCESSIVE_AMOUNT", "MISSING_AUTHORIZATION",
)

# Administrative risk statements only; no clinical content.
MODEL_RISK_HYPOTHESES = {
    "EXCESSIVE_AMOUNT": "The amount exceeds the coverage ceiling.",
    "MISSING_AUTHORIZATION": "No payment authorization is available.",
    "DUPLICATE_REQUEST": "This request is a duplicate.",
    "DIRECT_PAYMENT": "The payment is made in cash to the patient.",
    "SEPARATION_OF_ROLES": "The same person approves and pays this request.",
    "INVOICE_REQUIRED": "No final provider invoice is available.",
    "PROVIDER_CONTRACT": "The provider is not a contracted partner facility.",
}


# --------------------------------------------------------------------------- #
# Helpers                                                                      #
# --------------------------------------------------------------------------- #
def as_dict(value) -> dict:
    return value if isinstance(value, dict) else {}


def as_list(value) -> list:
    return value if isinstance(value, list) else []


def to_number(value) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number == number and number not in (float("inf"), float("-inf")) else None


def document_labels(documents: list) -> set[str]:
    labels: set[str] = set()
    for item in documents:
        if isinstance(item, str):
            labels.add(item.lower())
        elif isinstance(item, dict):
            for key in ("type", "name", "kind", "id"):
                value = item.get(key)
                if isinstance(value, str):
                    labels.add(value.lower())
    return labels


def notes_dict(request: dict) -> dict:
    return as_dict(request.get("notes"))


# --------------------------------------------------------------------------- #
# Deterministic rule engine (always runs as the safety baseline)               #
# --------------------------------------------------------------------------- #
def rule_assess(request: dict) -> dict:
    amount = to_number(request.get("amount"))
    currency = str(request.get("currency") or "XAF").upper()
    status = str(request.get("status") or "pending").lower()
    provider_id = request.get("providerId")
    documents = as_list(request.get("documents"))
    history = as_dict(request.get("history"))
    notes = notes_dict(request)
    doc_labels = document_labels(documents)
    doc_text = " ".join(doc_labels)

    payment_intent = status in {
        "invoiced", "to_pay", "for_payment", "ready_to_pay", "payment_pending",
    } or notes.get("paymentRequested") is True or history.get("paymentRequested") is True

    codes: list[str] = []
    alerts: list[str] = []
    penalties = 0

    def flag(code: str, message: str, penalty: int) -> None:
        nonlocal penalties
        if code not in codes:
            codes.append(code)
        penalties += penalty
        alerts.append(message)

    # Amount / ceiling (demo rule, illustrative).
    care_type = str(
        notes.get("careType") or request.get("careType") or history.get("careType") or "consultation"
    ).strip().lower()
    ceiling = CEILINGS_XAF.get(care_type, DEFAULT_CEILING)
    if amount is None or amount < 0:
        flag("EXCESSIVE_AMOUNT", "Amount is missing or invalid; manual check required.", 25)
    elif amount > ceiling:
        flag(
            "EXCESSIVE_AMOUNT",
            "Amount %s %s exceeds the demo ceiling for %s (%s XAF)."
            % (amount, currency, care_type, ceiling),
            35,
        )

    # Invoice before payment.
    if payment_intent and "invoice" not in doc_text and not history.get("invoiceSubmitted"):
        flag("INVOICE_REQUIRED", "Payment intent without a final provider invoice.", 20)

    # Authorization reference before payment.
    authorization = history.get("authorizationRef") or notes.get("authorizationRef")
    if payment_intent and not authorization and "authorization" not in doc_text:
        flag("MISSING_AUTHORIZATION", "Payment intent without an authorization reference.", 25)

    # Provider contract.
    contracted = history.get("contractedProviders")
    if not provider_id:
        flag("PROVIDER_CONTRACT", "Provider identifier is missing.", 15)
    elif (history.get("providerContract") is False or notes.get("providerContract") is False
          or (isinstance(contracted, list) and provider_id not in contracted)):
        flag("PROVIDER_CONTRACT", "Provider is not confirmed as a contracted partner.", 25)

    # Duplicate request.
    if history.get("duplicate") is True or to_number(history.get("similarRequests")):
        similar = to_number(history.get("similarRequests")) or 0
        if history.get("duplicate") is True or similar >= 1:
            flag("DUPLICATE_REQUEST", "Possible duplicate request detected in history.", 30)

    # Separation of roles.
    approver = history.get("approverId")
    cashier = history.get("cashierId")
    if (approver and cashier and str(approver) == str(cashier)) or notes.get("sameActor") is True:
        flag("SEPARATION_OF_ROLES", "Approval and payment attributed to the same actor.", 25)

    # Direct payment (no cash to patient).
    payment_method = str(
        notes.get("paymentMethod") or history.get("paymentMethod") or ""
    ).strip().lower()
    if any(word in payment_method for word in ("cash", "espèce", "especes", "liquide")):
        flag("DIRECT_PAYMENT", "Cash-to-patient payment method is not allowed by demo rules.", 20)

    # Emergency referral (DRAFT administrative document rule, not a clinical rule).
    urgent = notes.get("urgent") is True or history.get("urgent") is True
    if urgent and "emergency" not in doc_text and "urgence" not in doc_text:
        flag("EMERGENCY_REFERRAL", "Urgent flag without an emergency document (draft rule).", 10)

    # Fee-rate checks (informational demo rates).
    operation = str(notes.get("operation") or request.get("operation") or "").strip().lower()
    premium = notes.get("premium") is True or "premium" in str(notes.get("mode") or "").lower()
    fee_rate = to_number(history.get("feeRate"))
    expected_rate = None
    if "diaspora" in operation:
        expected_rate = 0.005 if premium else 0.02
    elif "contribution" in operation or "cotisation" in operation:
        expected_rate = 0.003 if premium else 0.015
    if expected_rate is not None and fee_rate is not None and abs(fee_rate - expected_rate) > 0.001:
        flag(
            "DIASPORA_RATE" if "diaspora" in operation else "PREMIUM_RATE",
            "Applied fee rate differs from the demo rate for this operation.",
            10,
        )

    score = max(0, min(100, 100 - penalties))
    if penalties >= 35 or score < 50:
        recommendation = "reject"
    elif score < 80:
        recommendation = "review"
    else:
        recommendation = "approve"

    return {
        "score": score,
        "recommendation": recommendation,
        "reasonCodes": codes,
        "alerts": alerts,
        "penalties": penalties,
        "checksFailed": len(codes),
        "careType": care_type,
        "ceilingXAF": ceiling,
        "paymentIntent": payment_intent,
    }


# --------------------------------------------------------------------------- #
# Optional trained classifier                                                  #
# --------------------------------------------------------------------------- #
class Classifier:
    def __init__(self, tokenizer, model, torch_module, id2label: dict, path: Path):
        self.tokenizer = tokenizer
        self.model = model
        self.torch = torch_module
        self.id2label = id2label
        self.path = path

    def risk_signals(self, summary: str) -> list[tuple[str, str, float]]:
        codes = list(MODEL_RISK_HYPOTHESES)
        hypotheses = [MODEL_RISK_HYPOTHESES[code] for code in codes]
        encoded = self.tokenizer(
            [summary] * len(hypotheses),
            hypotheses,
            padding=True,
            truncation=True,
            max_length=256,
            return_tensors="pt",
        )
        with self.torch.no_grad():
            logits = self.model(**encoded).logits
        probabilities = self.torch.softmax(logits, dim=-1).tolist()
        results = []
        for code, probs in zip(codes, probabilities):
            pairs = [(self.id2label.get(str(i), str(i)), float(value)) for i, value in enumerate(probs)]
            label, confidence = max(pairs, key=lambda item: item[1])
            if label == "entailment" and confidence >= 0.75:
                results.append((code, label, confidence))
        return results


def load_classifier() -> tuple[Classifier | None, str]:
    # Opt-in mémoire : pendant l'entraînement LoRA, on peut garder le port /ask
    # actif sans charger le classifieur NLI (~430 Mo). Les règles déterministes
    # restent seules responsables de /assess dans ce mode.
    if os.environ.get("IDM_NLI_DISABLED") == "1":
        return None, "NLI classifier disabled (IDM_NLI_DISABLED=1); deterministic rules active"
    if not (ADVISORY_DIR / "config.json").is_file():
        return None, "no trained model in ai/models/advisory (deterministic fallback active)"
    try:
        import torch
        from transformers import AutoModelForSequenceClassification, AutoTokenizer
    except ImportError as exc:
        return None, "Python dependencies unavailable (%s); deterministic fallback active" % exc
    try:
        tokenizer = AutoTokenizer.from_pretrained(str(ADVISORY_DIR), local_files_only=True)
        model = AutoModelForSequenceClassification.from_pretrained(
            str(ADVISORY_DIR), local_files_only=True
        )
        model.eval()
    except Exception as exc:
        return None, "model load failed (%s); deterministic fallback active" % exc
    id2label = {int(key): value for key, value in getattr(model.config, "id2label", {}).items()}
    return Classifier(tokenizer, model, torch, id2label, ADVISORY_DIR), "trained classifier loaded locally"


CLASSIFIER, MODEL_STATUS = load_classifier()
RAG = RAGService() if RAGService else None


def llm_info() -> dict:
    if RAG is not None:
        return RAG.model_info()
    return {
        "name": "Qwen/Qwen2.5-0.5B-Instruct",
        "mode": "unavailable",
        "available": False,
        "loaded": False,
        "status": RAG_IMPORT_ERROR or "RAG module unavailable",
        "documents": 0,
        "sources": [],
    }


def model_info() -> dict:
    info = {
        "name": MODEL_ID,
        "mode": "trained-classifier" if CLASSIFIER else "deterministic-fallback",
        "trained": CLASSIFIER is not None,
        "draft": True,
        "localPath": str(ADVISORY_DIR) if CLASSIFIER else None,
        "status": MODEL_STATUS,
    }
    info["llm"] = llm_info()
    return info


def build_summary(request: dict, rules: dict) -> str:
    """Administrative summary only; never includes notes or diagnosis text."""
    return (
        "Advisory review. Amount %s %s. Status %s. Care type %s. "
        "Payment intent %s. Documents %d. Failed rule checks %d."
        % (
            request.get("amount"), request.get("currency") or "XAF",
            request.get("status") or "pending", rules["careType"],
            "yes" if rules["paymentIntent"] else "no",
            len(as_list(request.get("documents"))), rules["checksFailed"],
        )
    )


def assess(request: dict) -> dict:
    """Return an advisory assessment. No side effects, no clinical text."""
    request = as_dict(request)
    rules = rule_assess(request)

    model_codes: list[str] = []
    if CLASSIFIER:
        try:
            for code, label, confidence in CLASSIFIER.risk_signals(build_summary(request, rules)):
                if code not in rules["reasonCodes"]:
                    model_codes.append(code)
                    rules["alerts"].append(
                        "Draft classifier flags %s (entailment %.0f%%)." % (code, confidence * 100)
                    )
                    rules["penalties"] += 5
        except Exception as exc:  # classifier must never break the advisory path
            rules["alerts"].append("Draft classifier unavailable for this request (%s)." % exc)

    rules["score"] = max(0, min(100, 100 - rules["penalties"]))
    if rules["penalties"] >= 35 or rules["score"] < 50:
        rules["recommendation"] = "reject"
    elif rules["score"] < 80:
        rules["recommendation"] = "review"
    else:
        rules["recommendation"] = "approve"

    request_id = str(request.get("requestId") or "unknown")
    codes = rules["reasonCodes"]
    trace = (
        "request=%s; score=%d/100; recommendation=%s; failed_checks=%d; "
        "codes=%s; classifier_signals=%d; no clinical text retained"
        % (
            request_id, rules["score"], rules["recommendation"], rules["checksFailed"],
            ",".join(codes) if codes else "none", len(model_codes),
        )
    )

    # Le LLM n'explique que des métadonnées déterministes : il ne modifie ni le
    # score, ni la recommandation, ni aucun effet métier. La génération est
    # coûteuse sur CPU : elle n'est lancée que si le client la demande
    # explicitement (withExplanation), pour que l'évaluation reste instantanée.
    language = request.get("lang") or request.get("language") or "fr"
    explanation = {"explanation": "", "sources": [], "available": False}
    wants_explanation = request.get("withExplanation") is True
    if RAG is not None and wants_explanation:
        try:
            explanation = RAG.explain({
                "score": rules["score"],
                "recommendation": rules["recommendation"],
                "reasonCodes": codes,
                "checksFailed": rules["checksFailed"],
                "stage": request.get("stage") or "review",
            }, language)
        except Exception as exc:  # l'explication ne doit jamais casser l'avis
            explanation = {
                "explanation": "Explanation unavailable (%s)." % type(exc).__name__,
                "sources": [],
                "available": False,
            }

    return {
        "requestId": request_id,
        "score": rules["score"],
        "recommendation": rules["recommendation"],
        "reasonCodes": codes,
        "alerts": rules["alerts"],
        "traceSummary": trace,
        "explanation": explanation.get("explanation", ""),
        "sources": explanation.get("sources", []),
        "explanationAvailable": bool(explanation.get("available")),
        "model": model_info(),
        "advisoryOnly": True,
        "draft": True,
        "disclaimer": DISCLAIMER,
    }


# --------------------------------------------------------------------------- #
# HTTP layer                                                                   #
# --------------------------------------------------------------------------- #
class Handler(BaseHTTPRequestHandler):
    server_version = "IDM-AI-Advisory/0.1-draft"

    def _cors(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Max-Age", "86400")
        self.send_header("Cache-Control", "no-store")

    def _json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self._cors()
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:  # noqa: N802 (stdlib API)
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _read_json(self):
        length_header = self.headers.get("Content-Length")
        try:
            length = int(length_header or "0")
        except ValueError:
            length = -1
        if length < 0 or length > MAX_BODY_BYTES:
            self._json(413, {"error": "invalid or oversized request body"})
            return None
        raw = self.rfile.read(length)
        try:
            payload = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._json(400, {"error": "request body must be valid JSON"})
            return None
        if not isinstance(payload, dict):
            self._json(400, {"error": "request body must be a JSON object"})
            return None
        return payload

    def do_GET(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        if path == "/health":
            self._json(200, {
                "status": "ok",
                "service": "idimeps-ai-advisory",
                "draft": True,
                "model": model_info(),
                "assistant": llm_info(),
                "disclaimer": DISCLAIMER,
            })
        else:
            self._json(404, {"error": "not found", "endpoints": ["/health", "/assess", "/ask"]})

    def do_POST(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        if path not in ("/assess", "/ask"):
            self._json(404, {"error": "not found", "endpoints": ["/health", "/assess", "/ask"]})
            return

        payload = self._read_json()
        if payload is None:
            return

        if path == "/assess":
            try:
                self._json(200, assess(payload))
            except Exception as exc:  # never leak diagnosis text or stack traces
                self._json(500, {
                    "error": "advisory assessment unavailable",
                    "detail": type(exc).__name__,
                    "disclaimer": DISCLAIMER,
                })
            return

        question = str(payload.get("question") or "").strip()
        if not question:
            self._json(400, {"error": "question is required"})
            return
        if RAG is None:
            self._json(503, {
                "error": "documentary assistant unavailable",
                "detail": RAG_IMPORT_ERROR or "RAG module unavailable",
                "disclaimer": DISCLAIMER,
            })
            return
        try:
            result = RAG.answer(question, payload.get("lang") or "fr")
            result.update({
                "requestId": payload.get("requestId"),
                "advisoryOnly": True,
                "draft": True,
                "disclaimer": DISCLAIMER,
                "model": llm_info(),
            })
            self._json(200, result)
        except Exception as exc:
            self._json(500, {
                "error": "documentary assistant unavailable",
                "detail": type(exc).__name__,
                "disclaimer": DISCLAIMER,
            })

    def log_message(self, fmt: str, *args) -> None:
        sys.stderr.write("[IDM-AI] %s - %s\n" % (self.address_string(), fmt % args))


def main() -> int:
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    # Préchauffage du LLM en arrière-plan : le service répond tout de suite à
    # /health, mais la première génération n'a plus à payer le chargement du
    # modèle (plusieurs dizaines de secondes sur CPU). Désactivable via
    # IDM_LLM_PRELOAD=0.
    if RAG is not None and os.environ.get("IDM_LLM_PRELOAD", "1") != "0":
        threading.Thread(target=RAG._ensure_llm, name="idm-llm-preload", daemon=True).start()
        print("[IDM-AI] Préchargement du LLM local en arrière-plan…")
    print("[IDM-AI] Advisory service (DRAFT) on http://%s:%d" % (HOST, PORT))
    print("[IDM-AI] %s" % MODEL_STATUS)
    print("[IDM-AI] %s" % DISCLAIMER)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
