#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""IDIMEPS-Santé — entraînement local d'un adaptateur LoRA pour le LLM d'assistance.

Ce script modifie réellement les poids du LLM local : il apprend un adaptateur
LoRA (rang faible) sur des paires question/réponse ancrées dans les fiches
documentaires du dépôt, puis enregistre l'adaptateur et son manifeste. À
l'inférence, ``ai/rag.py`` vérifie le SHA-256 du fichier, applique la
modification (W = W + B·A·alpha/r) et fusionne les poids en mémoire.

Contraintes volontaires :
  * 100 % hors ligne, aucune dépendance nouvelle (pas de ``peft``, pas de
    ``datasets``) : PyTorch et Transformers suffisent ;
  * CPU uniquement, mémoire maîtrisée : seules les dernières couches portent un
    adaptateur, les couches basses restent gelées (aucun graphe d'autant) ;
  * le modèle de base est vérifié (taille + SHA-256) contre
    ``scripts/qwen-manifest.json`` avant tout entraînement ;
  * aucune donnée clinique, aucun secret : les réponses sont administratives et
    strictement consultatives ;
  * l'adaptateur ne remplace jamais le RAG ni les garde-fous : il ne fait que
    modifier le style/la fidélité de génération.

Exemples :
  python ai/train_llm.py --check-data
  python ai/train_llm.py --dry-run
  python ai/train_llm.py --epochs 1 --max-steps 2      # test rapide
  python ai/train_llm.py --epochs 2                    # entraînement complet
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import random
import sys
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

from lora import TARGETS, inject_lora

# Hors ligne par défaut : aucun téléchargement de modèle à l'entraînement.
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")

AI_DIR = Path(__file__).resolve().parent
ROOT = AI_DIR.parent
DEFAULT_DATA = AI_DIR / "data" / "llm_qa.jsonl"
DEFAULT_BASE = AI_DIR / "models" / "llm"
DEFAULT_OUT = AI_DIR / "models" / "llm-adapter"
QWEN_MANIFEST = ROOT / "scripts" / "qwen-manifest.json"
BASE_MODEL_NAME = "Qwen/Qwen2.5-0.5B-Instruct"
SCHEMA = "idimeps.llm-adapter/1"
TARGETS = ("q_proj", "v_proj")
REQUIRED_FIELDS = ("id", "language", "context", "question", "answer", "source")
MAX_CONTEXT_CHARS = 2000


def _configure_stdout() -> None:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass


def sha256_file(path: Path, chunk_size: int = 4 * 1024 * 1024) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        while True:
            block = handle.read(chunk_size)
            if not block:
                break
            digest.update(block)
    return digest.hexdigest()


def file_info(path: Path) -> dict:
    return {
        "file": path.name,
        "size": path.stat().st_size,
        "sha256": sha256_file(path),
    }


# --------------------------------------------------------------------------- #
# Données                                                                      #
# --------------------------------------------------------------------------- #
def load_examples(path: Path) -> list[dict]:
    """Valide le JSONL avec la bibliothèque standard uniquement."""
    examples: list[dict] = []
    seen: set[str] = set()
    with open(path, "r", encoding="utf-8") as handle:
        for lineno, raw in enumerate(handle, start=1):
            line = raw.strip()
            if not line:
                continue
            try:
                row = json.loads(line)
            except json.JSONDecodeError as exc:
                raise ValueError("ligne %d : JSON invalide (%s)" % (lineno, exc)) from exc
            if not isinstance(row, dict):
                raise ValueError("ligne %d : objet JSON attendu" % lineno)
            for field in REQUIRED_FIELDS:
                if not isinstance(row.get(field), str) or not row[field].strip():
                    raise ValueError("ligne %d : champ %r manquant ou vide" % (lineno, field))
            if row["id"] in seen:
                raise ValueError("ligne %d : identifiant dupliqué %r" % (lineno, row["id"]))
            seen.add(row["id"])
            if row["language"] not in ("fr", "en"):
                raise ValueError("ligne %d : langue %r non supportée (fr/en)" % (lineno, row["language"]))
            if len(row["context"]) > MAX_CONTEXT_CHARS:
                raise ValueError("ligne %d : contexte trop long (%d caractères)" % (lineno, len(row["context"])))
            examples.append(row)
    if not examples:
        raise ValueError("aucun exemple dans %s" % path)
    return examples


def describe(examples: list[dict]) -> None:
    languages = Counter(row["language"] for row in examples)
    sources = Counter(row["source"] for row in examples)
    print("Exemples : %d" % len(examples))
    print("Langues  : %s" % ", ".join("%s=%d" % kv for kv in sorted(languages.items())))
    print("Sources  : %s" % ", ".join("%s=%d" % kv for kv in sorted(sources.items())))


# --------------------------------------------------------------------------- #
# Encodage identique à l'inférence                                             #
# --------------------------------------------------------------------------- #
def _encode(tokenizer, instruction: str, context: str, question: str, target: str):
    from rag import build_ask_prompt  # import local : évite d'importer torch tôt

    prompt = build_ask_prompt(instruction, context, question)
    prompt_ids = tokenizer(prompt, add_special_tokens=False)["input_ids"]
    target_ids = tokenizer(target, add_special_tokens=False)["input_ids"]
    return prompt_ids, target_ids


def encode_example(tokenizer, row: dict, max_seq_len: int) -> dict:
    """Prompt + réponse, avec contexte réduit si nécessaire pour tenir au budget."""
    from rag import INSTRUCTION_EN, INSTRUCTION_FR

    instruction = INSTRUCTION_FR if row["language"] == "fr" else INSTRUCTION_EN
    answer = row["answer"].strip()
    target = answer if answer.endswith("<|im_end|>") else answer + "<|im_end|>"
    context = row["context"].strip()

    prompt_ids, target_ids = _encode(tokenizer, instruction, context, row["question"], target)
    if len(prompt_ids) + len(target_ids) > max_seq_len:
        # Réduit progressivement le contexte (jamais la consigne ni la réponse).
        low, high = 0, len(context)
        best = None
        while low <= high:
            middle = (low + high) // 2
            candidate = context[:middle].rstrip()
            p_ids, t_ids = _encode(tokenizer, instruction, candidate, row["question"], target)
            if len(p_ids) + len(t_ids) <= max_seq_len:
                best = (candidate, p_ids, t_ids)
                low = middle + 1
            else:
                high = middle - 1
        if best is None:
            raise ValueError(
                "exemple %s trop long même sans contexte (%d + %d tokens)"
                % (row["id"], len(prompt_ids), len(target_ids))
            )
        context, prompt_ids, target_ids = best

    input_ids = prompt_ids + target_ids
    labels = [-100] * len(prompt_ids) + list(target_ids)
    return {
        "id": row["id"],
        "input_ids": input_ids,
        "labels": labels,
        "prompt_tokens": len(prompt_ids),
        "answer_tokens": len(target_ids),
        "context": context,
    }


# --------------------------------------------------------------------------- #
# Vérification du modèle de base                                               #
# --------------------------------------------------------------------------- #
def verify_base_model(base: Path, allow_unverified: bool, check_sha: bool) -> dict:
    weight = base / "model.safetensors"
    if not (base / "config.json").is_file() or not weight.is_file():
        raise FileNotFoundError(
            "modèle de base incomplet dans %s (config.json + model.safetensors requis)" % base
        )
    info = {"name": BASE_MODEL_NAME, "dir": str(base), "size": weight.stat().st_size}
    expected = None
    if QWEN_MANIFEST.is_file():
        manifest = json.loads(QWEN_MANIFEST.read_text(encoding="utf-8"))
        for entry in manifest.get("expected", []):
            if entry.get("canonicalName") == "model.safetensors":
                expected = entry
                break
    if expected is None:
        if not allow_unverified:
            raise RuntimeError(
                "aucune empreinte de référence dans %s ; utilisez --allow-unverified-base "
                "en connaissance de cause" % QWEN_MANIFEST
            )
        info["sha256"] = None
        info["verified"] = False
        return info
    if info["size"] != int(expected.get("size", -1)):
        raise RuntimeError(
            "taille du modèle de base invalide : %d octets (attendu %s)"
            % (info["size"], expected.get("size"))
        )
    if check_sha:
        actual = sha256_file(weight)
        if actual != expected.get("sha256"):
            raise RuntimeError(
                "SHA-256 du modèle de base invalide : %s (attendu %s)"
                % (actual, expected.get("sha256"))
            )
        info["sha256"] = actual
        info["verified"] = True
    else:
        info["sha256"] = expected.get("sha256")
        info["verified"] = False
    return info


# --------------------------------------------------------------------------- #
# Boucle d'entraînement                                                        #
# --------------------------------------------------------------------------- #
def batch_tensors(torch, encoded: list[dict], pad_id: int):
    max_len = max(len(item["input_ids"]) for item in encoded)
    input_ids, attention, labels = [], [], []
    for item in encoded:
        pad = max_len - len(item["input_ids"])
        input_ids.append(item["input_ids"] + [pad_id] * pad)
        attention.append([1] * len(item["input_ids"]) + [0] * pad)
        labels.append(item["labels"] + [-100] * pad)
    return (
        torch.tensor(input_ids, dtype=torch.long),
        torch.tensor(attention, dtype=torch.long),
        torch.tensor(labels, dtype=torch.long),
    )


def evaluate(torch, model, encoded_rows: list[dict], pad_id: int, batch_size: int) -> float | None:
    if not encoded_rows:
        return None
    model.eval()
    losses = []
    with torch.no_grad():
        for start in range(0, len(encoded_rows), batch_size):
            batch = encoded_rows[start:start + batch_size]
            input_ids, attention, labels = batch_tensors(torch, batch, pad_id)
            output = model(input_ids=input_ids, attention_mask=attention, labels=labels)
            losses.append(float(output.loss))
    model.train()
    return sum(losses) / len(losses)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Entraîne un adaptateur LoRA local pour le LLM documentaire."
    )
    parser.add_argument("--data", default=str(DEFAULT_DATA), help="jeu QA JSONL")
    parser.add_argument("--base", default=str(DEFAULT_BASE), help="modèle de base local")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="dossier de l'adaptateur")
    parser.add_argument("--epochs", type=float, default=2.0, help="nombre d'époques")
    parser.add_argument("--batch-size", type=int, default=1, help="taille de lot (CPU)")
    parser.add_argument("--grad-accum", type=int, default=2, help="accumulation de gradient")
    parser.add_argument("--lr", type=float, default=1e-3, help="taux d'apprentissage")
    parser.add_argument("--rank", type=int, default=8, help="rang LoRA")
    parser.add_argument("--alpha", type=int, default=16, help="alpha LoRA")
    parser.add_argument("--dropout", type=float, default=0.0, help="dropout LoRA")
    parser.add_argument("--layers", type=int, default=8, help="nombre de dernières couches adaptées")
    parser.add_argument("--max-seq-len", type=int, default=512, help="longueur maximale (prompt+réponse)")
    parser.add_argument("--eval-ratio", type=float, default=0.1, help="part de validation déterministe")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--threads", type=int, default=min(4, os.cpu_count() or 1))
    parser.add_argument("--max-steps", type=int, default=0, help="limite d'étapes d'optimisation (test)")
    parser.add_argument("--tag", default="qa-lora", help="nom lisible de l'adaptateur")
    parser.add_argument("--check-data", action="store_true", help="valide le JSONL et sort")
    parser.add_argument("--dry-run", action="store_true", help="tokenise sans entraîner")
    parser.add_argument("--allow-unverified-base", action="store_true")
    parser.add_argument("--skip-base-sha", action="store_true", help="ne pas recalculer le SHA du modèle de base")
    return parser


def main(argv: list[str] | None = None) -> int:
    _configure_stdout()
    args = build_parser().parse_args(argv)

    try:
        rows = load_examples(Path(args.data))
    except (OSError, ValueError) as exc:
        print("ERREUR données : %s" % exc, file=sys.stderr)
        return 2
    describe(rows)
    if args.check_data:
        print("Jeu de données valide.")
        return 0

    if args.max_seq_len < 64:
        print("ERREUR : --max-seq-len doit être >= 64", file=sys.stderr)
        return 2
    if not 0.0 <= args.eval_ratio < 0.5:
        print("ERREUR : --eval-ratio doit être dans [0, 0.5)", file=sys.stderr)
        return 2

    base = Path(args.base).resolve()
    try:
        base_info = verify_base_model(
            base,
            allow_unverified=args.allow_unverified_base,
            check_sha=not args.skip_base_sha,
        )
    except (OSError, RuntimeError, ValueError) as exc:
        print("ERREUR modèle de base : %s" % exc, file=sys.stderr)
        return 2

    try:
        import torch
        from transformers import AutoModelForCausalLM, AutoTokenizer
        from safetensors.torch import save_file
    except ImportError as exc:
        print(
            "ERREUR dépendance manquante (%s). Installez ai/requirements.txt ; "
            "--check-data reste utilisable sans dépendance." % exc,
            file=sys.stderr,
        )
        return 2

    torch.set_num_threads(max(1, args.threads))
    random.seed(args.seed)
    torch.manual_seed(args.seed)

    print("Modèle de base : %s" % base)
    print("Base vérifiée : taille=%d sha256=%s" % (
        base_info["size"], (base_info.get("sha256") or "non vérifié")[:16] + "…"
    ))
    print("Chargement du tokenizer…")
    tokenizer = AutoTokenizer.from_pretrained(str(base), local_files_only=True)
    if tokenizer.pad_token_id is None:
        tokenizer.pad_token = tokenizer.eos_token
    pad_id = tokenizer.pad_token_id

    # Découpage déterministe AVANT tokenisation (les derniers exemples servent
    # de validation ; aucun mélange aléatoire du split).
    split_at = max(1, len(rows) - int(len(rows) * args.eval_ratio))
    train_rows, eval_rows = rows[:split_at], rows[split_at:]
    print("Split : %d entraînement / %d validation" % (len(train_rows), len(eval_rows)))

    print("Tokenisation (budget %d tokens)…" % args.max_seq_len)
    encoded_train, encoded_eval = [], []
    try:
        for row in train_rows:
            encoded_train.append(encode_example(tokenizer, row, args.max_seq_len))
        for row in eval_rows:
            encoded_eval.append(encode_example(tokenizer, row, args.max_seq_len))
    except ValueError as exc:
        print("ERREUR tokenisation : %s" % exc, file=sys.stderr)
        return 2

    lengths = [len(item["input_ids"]) for item in encoded_train + encoded_eval]
    print("Tokens : min=%d max=%d moyen=%.0f" % (
        min(lengths), max(lengths), sum(lengths) / len(lengths)
    ))
    if args.dry_run:
        print("Dry-run terminé : aucun poids modifié.")
        return 0

    print("Chargement du modèle (float32, CPU)…")
    load_started = time.time()
    try:
        model = AutoModelForCausalLM.from_pretrained(
            str(base),
            local_files_only=True,
            torch_dtype=torch.float32,
            low_cpu_mem_usage=True,
        )
    except TypeError:
        model = AutoModelForCausalLM.from_pretrained(
            str(base), local_files_only=True, torch_dtype=torch.float32
        )
    print("Modèle chargé en %.1fs" % (time.time() - load_started))

    attached, trainable, start_layer = inject_lora(
        model, args.layers, args.rank, args.alpha, args.dropout
    )
    model.train()
    trainable_params = sum(p.numel() for p in trainable)
    print("LoRA : %d couches (à partir de %d), rang=%d alpha=%d, %d paramètres entraînables" % (
        args.layers, start_layer, args.rank, args.alpha, trainable_params
    ))

    baseline = evaluate(torch, model, encoded_eval, pad_id, max(1, args.batch_size))
    if baseline is not None:
        print("Perte de validation avant entraînement : %.4f" % baseline)

    optimizer = torch.optim.AdamW(trainable, lr=args.lr, weight_decay=0.0)
    steps_per_epoch = max(1, math.ceil(len(encoded_train) / max(1, args.grad_accum)))
    planned_steps = max(1, int(round(steps_per_epoch * max(0.01, args.epochs))))
    if args.max_steps > 0:
        planned_steps = min(planned_steps, args.max_steps)
    warmup = max(1, int(planned_steps * 0.1))

    def lr_lambda(step: int) -> float:
        if step < warmup:
            return (step + 1) / warmup
        progress = (step - warmup) / max(1, planned_steps - warmup)
        return 0.1 + 0.9 * 0.5 * (1.0 + math.cos(math.pi * min(1.0, progress)))

    scheduler = torch.optim.lr_scheduler.LambdaLR(optimizer, lr_lambda)

    order = list(range(len(encoded_train)))
    rng = random.Random(args.seed)
    step = 0
    micro = 0
    running = 0.0
    run_started = time.time()
    optimizer.zero_grad(set_to_none=True)
    print("Entraînement : %d étapes d'optimisation prévues (batch=%d, accumulation=%d)…" % (
        planned_steps, args.batch_size, args.grad_accum
    ))

    stop = False
    for epoch in range(max(1, int(math.ceil(args.epochs)))):
        rng.shuffle(order)
        for position, index in enumerate(order):
            item = encoded_train[index]
            input_ids, attention, labels = batch_tensors(torch, [item], pad_id)
            output = model(input_ids=input_ids, attention_mask=attention, labels=labels)
            loss = output.loss / max(1, args.grad_accum)
            loss.backward()
            running += float(output.loss)
            micro += 1
            if micro % args.grad_accum == 0 or position == len(order) - 1:
                torch.nn.utils.clip_grad_norm_(trainable, 1.0)
                optimizer.step()
                scheduler.step()
                optimizer.zero_grad(set_to_none=True)
                step += 1
                if step % 5 == 0 or step == 1:
                    elapsed = time.time() - run_started
                    print("  étape %d/%d  perte=%.4f  lr=%.2e  %.1fs" % (
                        step, planned_steps, running / max(1, micro),
                        scheduler.get_last_lr()[0], elapsed
                    ))
                if step >= planned_steps:
                    stop = True
                    break
        if stop:
            break

    train_seconds = time.time() - run_started
    final_loss = running / max(1, micro)
    eval_loss = evaluate(torch, model, encoded_eval, pad_id, max(1, args.batch_size))
    print("Entraînement terminé : perte moyenne=%.4f, validation=%s, %.1fs" % (
        final_loss, ("%.4f" % eval_loss) if eval_loss is not None else "n/a", train_seconds
    ))

    # Sauvegarde atomique de l'adaptateur (avant fusion, pour rester réversible).
    out_dir = Path(args.out).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    adapter_path = out_dir / "adapter.safetensors"
    tmp_path = out_dir / ("adapter.%d.tmp" % os.getpid())
    state = {}
    for name, wrapper in attached:
        state[name + ".lora_A"] = wrapper.lora_A.detach().cpu().contiguous()
        state[name + ".lora_B"] = wrapper.lora_B.detach().cpu().contiguous()
    save_file(state, str(tmp_path), metadata={"format": "pt", "schema": SCHEMA})
    os.replace(tmp_path, adapter_path)
    adapter_info = file_info(adapter_path)
    print("Adaptateur : %s (%d octets, sha256=%s…)" % (
        adapter_path, adapter_info["size"], adapter_info["sha256"][:16]
    ))

    dataset_info = file_info(Path(args.data).resolve())
    manifest = {
        "schema": SCHEMA,
        "kind": "lora",
        "tag": args.tag,
        "createdAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "base": base_info,
        "dataset": {
            **dataset_info,
            "examples": len(rows),
            "trainExamples": len(encoded_train),
            "evalExamples": len(encoded_eval),
            "languages": dict(sorted(Counter(row["language"] for row in rows).items())),
            "sources": dict(sorted(Counter(row["source"] for row in rows).items())),
        },
        "adapter": adapter_info,
        "hyperparameters": {
            "rank": args.rank,
            "alpha": args.alpha,
            "dropout": args.dropout,
            "scaling": args.alpha / args.rank,
            "targets": list(TARGETS),
            "adaptedLayers": args.layers,
            "firstAdaptedLayer": start_layer,
            "epochs": args.epochs,
            "batchSize": args.batch_size,
            "gradientAccumulation": args.grad_accum,
            "learningRate": args.lr,
            "maxSeqLen": args.max_seq_len,
            "seed": args.seed,
            "maxSteps": args.max_steps or None,
            "optimizerSteps": step,
            "trainableParameters": trainable_params,
        },
        "metrics": {
            "finalLoss": round(final_loss, 6),
            "evalLossBefore": round(baseline, 6) if baseline is not None else None,
            "evalLossAfter": round(eval_loss, 6) if eval_loss is not None else None,
            "trainSeconds": round(train_seconds, 1),
        },
        "software": {
            "torch": torch.__version__,
            "transformers": __import__("transformers").__version__,
            "python": sys.version.split()[0],
        },
        "advisoryOnly": True,
        "nonClinical": True,
        "notes": [
            "Adaptateur LoRA entraîné hors ligne sur des paires QA documentaires locales.",
            "Fusion à l'inférence : W = W + B·A·(alpha/r), après vérification du SHA-256.",
            "Le RAG, les garde-fous et le refus tarifaire restent actifs ; l'adaptateur ne les remplace pas.",
            "Aucune donnée clinique, aucun secret, aucune clé API dans le jeu d'entraînement.",
        ],
    }
    manifest_path = out_dir / "adapter-manifest.json"
    tmp_manifest = out_dir / ("adapter-manifest.%d.tmp" % os.getpid())
    tmp_manifest.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp_manifest, manifest_path)
    print("Manifeste : %s" % manifest_path)
    print("L'adaptateur sera chargé et fusionné au prochain démarrage de ai/serve.py.")
    print("CONSULTATIF UNIQUEMENT — un humain approuve ; la caisse exécute le paiement.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
