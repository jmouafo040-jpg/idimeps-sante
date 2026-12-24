#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""IDIMEPS-Santé — fine-tuning local NLI model for the advisory service.

DRAFT / NON-CLINICAL. The resulting model only produces an advisory signal.
It never authorizes, approves or pays a claim. A human approves; the cashier pays.

Data is read with the Python standard library ``json`` only. No ``datasets``,
``scikit-learn`` or ``pandas`` import is used: plain lists/dicts are handed to
``transformers.Trainer`` through a small ``torch.utils.data.Dataset``.

Default behaviour is fully offline. Use ``--allow-download`` only if you
deliberately want Hugging Face to fetch the base model.
"""

from __future__ import annotations

import argparse
import atexit
import json
import os
import shutil
import sys
import tempfile
from collections import Counter
from functools import partial
from pathlib import Path

# Offline by default. Set before importing transformers/huggingface_hub.
_ALLOW_DOWNLOAD = "--allow-download" in sys.argv
if not _ALLOW_DOWNLOAD:
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")

AI_DIR = Path(__file__).resolve().parent
DEFAULT_DATA = AI_DIR / "data" / "train.jsonl"
DEFAULT_OUT = AI_DIR / "models" / "advisory"
DOWNLOADS_DIR = AI_DIR / "models" / "downloads"

MODEL_ID = "MoritzLaurer/multilingual-MiniLMv2-L6-mnli-xnli"
LABELS = ["entailment", "neutral", "contradiction"]
LABEL2ID = {name: index for index, name in enumerate(LABELS)}
ID2LABEL = {index: name for name, index in LABEL2ID.items()}
REQUIRED_FIELDS = (
    "id", "language", "premise", "hypothesis", "label", "reason_code",
    "source", "validation",
)

# The download proxy stored the selected model with a "minilm-" prefix.
# Stage these under canonical filenames in a temporary directory so that
# AutoTokenizer/AutoModel can load them without touching the download cache.
MINILM_FILES = {
    "minilm-config.json": "config.json",
    "minilm-model.safetensors": "model.safetensors",
    "minilm-tokenizer.json": "tokenizer.json",
    "minilm-tokenizer_config.json": "tokenizer_config.json",
    "minilm-sentencepiece.bpe.model": "sentencepiece.bpe.model",
}


class ModelNotFound(RuntimeError):
    """No usable local base model was found."""


# --------------------------------------------------------------------------- #
# Data loading — standard library only                                         #
# --------------------------------------------------------------------------- #
def load_examples(path: Path) -> list[dict]:
    """Read and validate the JSONL file with ``json`` (no third-party deps)."""
    examples: list[dict] = []
    seen_ids: set[str] = set()
    with open(path, "r", encoding="utf-8") as handle:
        for lineno, raw in enumerate(handle, start=1):
            line = raw.strip()
            if not line:
                continue
            try:
                row = json.loads(line)
            except json.JSONDecodeError as exc:
                raise ValueError("invalid JSON on line %d: %s" % (lineno, exc)) from exc
            if not isinstance(row, dict):
                raise ValueError("line %d is not a JSON object" % lineno)
            for field in REQUIRED_FIELDS:
                if not isinstance(row.get(field), str) or not row[field].strip():
                    raise ValueError("line %d: missing or empty field %r" % (lineno, field))
            if row["id"] in seen_ids:
                raise ValueError("line %d: duplicate id %r" % (lineno, row["id"]))
            seen_ids.add(row["id"])
            if row["label"] not in LABEL2ID:
                raise ValueError(
                    "line %d: label %r must be one of %s" % (lineno, row["label"], LABELS)
                )
            examples.append(row)
    if not examples:
        raise ValueError("no examples found in %s" % path)
    return examples


def describe(examples: list[dict]) -> None:
    languages = Counter(row["language"] for row in examples)
    labels = Counter(row["label"] for row in examples)
    reasons = Counter(row["reason_code"] for row in examples)
    drafts = sum(1 for row in examples if row["validation"].startswith("DRAFT"))
    print("Examples: %d" % len(examples))
    print("Languages: %s" % ", ".join("%s=%d" % kv for kv in sorted(languages.items())))
    print("Labels: %s" % ", ".join("%s=%d" % kv for kv in sorted(labels.items())))
    print("Reason codes: %d distinct" % len(reasons))
    print("Rows flagged DRAFT/unvalidated: %d" % drafts)
    if drafts:
        print("WARNING: draft rows are placeholders pending native-speaker validation.")


# --------------------------------------------------------------------------- #
# Model resolution — local first, HF cache second, opt-in download last        #
# --------------------------------------------------------------------------- #
def stage_downloads() -> str | None:
    missing = [name for name in MINILM_FILES if not (DOWNLOADS_DIR / name).is_file()]
    if missing:
        return None
    tmp = tempfile.mkdtemp(prefix="idm-minilm-")
    atexit.register(partial(shutil.rmtree, tmp, True))
    for source, target in MINILM_FILES.items():
        shutil.copyfile(str(DOWNLOADS_DIR / source), str(Path(tmp) / target))
    return tmp


def resolve_base_model(allow_download: bool) -> tuple[str, str | None]:
    """Return (path_or_model_id, temporary_directory_to_keep_alive)."""
    env_dir = os.environ.get("IDM_MODEL_DIR")
    if env_dir and (Path(env_dir) / "config.json").is_file():
        return str(Path(env_dir)), None

    local_base = AI_DIR / "models" / "base"
    if (local_base / "config.json").is_file():
        return str(local_base), None

    staged = stage_downloads()
    if staged:
        return staged, staged

    # Let transformers resolve from its own local HF cache only.
    if not allow_download:
        return MODEL_ID, None

    return MODEL_ID, None


# --------------------------------------------------------------------------- #
# Plain-list/dict dataset for Trainer                                          #
# --------------------------------------------------------------------------- #
def make_dataset_class(torch_module, tokenizer):
    class NliDataset(torch_module.utils.data.Dataset):
        """Holds plain dicts; tokenizes on access, returns dicts of lists."""

        def __init__(self, rows: list[dict], max_length: int):
            self.rows = rows
            self.max_length = max_length

        def __len__(self) -> int:
            return len(self.rows)

        def __getitem__(self, index: int) -> dict:
            row = self.rows[index]
            encoded = tokenizer(
                row["premise"],
                row["hypothesis"],
                truncation=True,
                max_length=self.max_length,
            )
            encoded["labels"] = LABEL2ID[row["label"]]
            return encoded

    return NliDataset


def make_collator(torch_module, tokenizer):
    class DictCollator:
        """Pad lists/dicts into tensors; keep labels as long integers."""

        def __call__(self, features: list[dict]) -> dict:
            labels = [feature["labels"] for feature in features]
            plain = [{key: value for key, value in f.items() if key != "labels"} for f in features]
            batch = tokenizer.pad(plain, padding=True, return_tensors="pt")
            batch["labels"] = torch_module.tensor(labels, dtype=torch_module.long)
            return batch

    return DictCollator()


def compute_metrics(eval_prediction) -> dict:
    """Accuracy computed in pure Python (no scikit-learn, no numpy import)."""
    predictions = eval_prediction.predictions
    labels = eval_prediction.label_ids
    correct = 0
    total = len(labels)
    for prediction, gold in zip(predictions, labels):
        scores = list(prediction)
        best = max(range(len(scores)), key=lambda i: scores[i])
        if best == int(gold):
            correct += 1
    return {"accuracy": (correct / total) if total else 0.0}


# --------------------------------------------------------------------------- #
# Entry point                                                                  #
# --------------------------------------------------------------------------- #
def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Fine-tune the local multilingual NLI model for advisory reason codes."
    )
    parser.add_argument("--epochs", type=float, default=2.0, help="number of training epochs")
    parser.add_argument("--batch-size", type=int, default=8, help="per-device batch size")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="output directory for model+tokenizer")
    parser.add_argument("--max-length", type=int, default=256, help="max tokenized sequence length")
    parser.add_argument("--data", default=str(DEFAULT_DATA), help="path to train.jsonl")
    parser.add_argument("--eval-ratio", type=float, default=0.1, help="deterministic holdout fraction")
    parser.add_argument("--lr", type=float, default=2e-5, help="learning rate")
    parser.add_argument(
        "--skip-unvalidated", action="store_true",
        help="exclude rows flagged DRAFT (placeholder/native validation required)",
    )
    parser.add_argument(
        "--allow-download", action="store_true",
        help="OPT-IN ONLY: allow Hugging Face to download the base model",
    )
    parser.add_argument(
        "--check-data", action="store_true",
        help="validate JSONL with the standard library only and exit (no deps needed)",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)

    try:
        rows = load_examples(Path(args.data))
    except (OSError, ValueError) as exc:
        print("ERROR: cannot read training data: %s" % exc, file=sys.stderr)
        return 2

    if args.skip_unvalidated:
        rows = [row for row in rows if not row["validation"].startswith("DRAFT")]
        if not rows:
            print("ERROR: no rows left after --skip-unvalidated", file=sys.stderr)
            return 2

    print("Loaded %d examples from %s" % (len(rows), args.data))
    describe(rows)
    if args.check_data:
        return 0

    try:
        import torch
        from transformers import (
            AutoConfig,
            AutoModelForSequenceClassification,
            AutoTokenizer,
            Trainer,
            TrainingArguments,
        )
    except ImportError as exc:
        print(
            "ERROR: missing Python dependency (%s).\n"
            "Install the wheels listed in ai/requirements.txt (CPU torch) first.\n"
            "You can validate the dataset without dependencies using --check-data."
            % exc,
            file=sys.stderr,
        )
        return 2

    base, _temporary = resolve_base_model(args.allow_download)
    print("Base model: %s" % base)

    try:
        config = AutoConfig.from_pretrained(
            base, local_files_only=not args.allow_download or base != MODEL_ID
        )
        config.num_labels = len(LABELS)
        config.id2label = ID2LABEL
        config.label2id = LABEL2ID
        config.problem_type = "single_label_classification"

        tokenizer = AutoTokenizer.from_pretrained(
            base, local_files_only=not args.allow_download or base != MODEL_ID
        )
        model = AutoModelForSequenceClassification.from_pretrained(
            base,
            config=config,
            local_files_only=not args.allow_download or base != MODEL_ID,
        )
    except Exception as exc:  # OSError / RuntimeError from local cache or safetensors
        print(
            "ERROR: cannot load model or tokenizer from %r: %s\n"
            "Check that ai/models/downloads/minilm-* files are complete, or set "
            "IDM_MODEL_DIR to a local model directory. The service itself works "
            "without training (deterministic fallback in ai/serve.py)."
            % (base, exc),
            file=sys.stderr,
        )
        return 2

    if args.max_length < 8:
        print("ERROR: --max-length must be at least 8", file=sys.stderr)
        return 2
    if not 0.0 <= args.eval_ratio < 1.0:
        print("ERROR: --eval-ratio must be in [0, 1)", file=sys.stderr)
        return 2

    split_at = max(1, len(rows) - int(len(rows) * args.eval_ratio))
    train_rows, eval_rows = rows[:split_at], rows[split_at:]
    if not train_rows:
        train_rows, eval_rows = rows, []

    dataset_cls = make_dataset_class(torch, tokenizer)
    train_dataset = dataset_cls(train_rows, args.max_length)
    eval_dataset = dataset_cls(eval_rows, args.max_length) if eval_rows else None
    collator = make_collator(torch, tokenizer)

    out_dir = Path(args.out).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    training_args = TrainingArguments(
        output_dir=str(out_dir / "trainer-runs"),
        num_train_epochs=args.epochs,
        per_device_train_batch_size=max(1, args.batch_size),
        per_device_eval_batch_size=max(1, args.batch_size),
        learning_rate=args.lr,
        warmup_ratio=0.06,
        weight_decay=0.01,
        logging_steps=10,
        save_strategy="no",
        report_to=[],
        seed=42,
    )

    trainer = Trainer(
        model=model,
        args=training_args,
        train_dataset=train_dataset,
        eval_dataset=eval_dataset,
        data_collator=collator,
        compute_metrics=compute_metrics,
    )

    print("Training (%d train / %d eval examples, %d epochs)..." % (
        len(train_rows), len(eval_rows), args.epochs
    ))
    trainer.train()

    trainer.save_model(str(out_dir))
    tokenizer.save_pretrained(str(out_dir))

    metadata = {
        "model_name": MODEL_ID,
        "base": base,
        "draft": True,
        "non_clinical": True,
        "languages": sorted({row["language"] for row in rows}),
        "examples": len(rows),
        "labels": LABELS,
        "validation_warning": "Local-language rows are DRAFT placeholders; native-speaker validation required.",
    }
    with open(out_dir / "advisory_meta.json", "w", encoding="utf-8") as handle:
        json.dump(metadata, handle, ensure_ascii=False, indent=2)

    if eval_dataset:
        print("Evaluation: %s" % trainer.evaluate())

    print("Saved model + tokenizer to %s" % out_dir)
    print("ADVISORY ONLY - a human must approve decisions; the cashier executes payment.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
