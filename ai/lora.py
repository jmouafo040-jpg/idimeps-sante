#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""IDIMEPS-Santé — LoRA minimal, partagé par l'entraînement et l'inférence.

Aucune dépendance à ``peft`` : uniquement PyTorch. L'adaptateur modifie les
projections ``q_proj`` et ``v_proj`` des dernières couches du décodeur, puis est
fusionné dans les poids de base à l'inférence (W = W + B·A·alpha/r).
"""

from __future__ import annotations

import math

TARGETS = ("q_proj", "v_proj")


def _torch():
    import torch  # import tardif : le module reste importable sans charger torch

    return torch


class LoRALinear:
    """Fabrique une couche LoRA ; retourne une instance ``nn.Module``."""

    def __new__(cls, base, rank: int, alpha: int, dropout: float = 0.0):
        torch = _torch()
        nn = torch.nn

        class _LoRALinear(nn.Module):
            def __init__(self):
                super().__init__()
                if rank <= 0:
                    raise ValueError("le rang LoRA doit être > 0")
                self.base = base
                self.rank = int(rank)
                self.alpha = int(alpha)
                self.scaling = float(alpha) / float(rank)
                self.lora_A = nn.Parameter(torch.empty(rank, base.in_features))
                self.lora_B = nn.Parameter(torch.zeros(base.out_features, rank))
                nn.init.kaiming_uniform_(self.lora_A, a=math.sqrt(5))
                self.dropout = nn.Dropout(dropout) if dropout > 0 else nn.Identity()
                for parameter in self.base.parameters():
                    parameter.requires_grad_(False)

            def forward(self, hidden_states):
                base_out = self.base(hidden_states)
                delta = self.dropout(hidden_states) @ self.lora_A.t() @ self.lora_B.t()
                return base_out + delta * self.scaling

        return _LoRALinear()


def inject_lora(
    model,
    layers: int,
    rank: int,
    alpha: int,
    dropout: float = 0.0,
    targets=TARGETS,
    first_layer: int | None = None,
):
    """Gèle le modèle et installe LoRA sur ``layers`` couches du décodeur.

    Retourne ``(attached, trainable, start)`` où ``attached`` contient des paires
    ``(préfixe_de_nom, wrapper)`` utilisées pour la sauvegarde et la fusion.
    """
    torch = _torch()
    for parameter in model.parameters():
        parameter.requires_grad_(False)

    decoder = model.model.layers
    total = len(decoder)
    if first_layer is None:
        start = max(0, total - max(1, int(layers)))
        count = max(1, int(layers))
    else:
        start = max(0, min(int(first_layer), total - 1))
        count = max(1, min(int(layers), total - start))

    attached = []
    for index in range(start, min(total, start + count)):
        layer = decoder[index]
        for target in targets:
            original = getattr(layer.self_attn, target)
            wrapper = LoRALinear(original, rank, alpha, dropout)
            setattr(layer.self_attn, target, wrapper)
            attached.append(("model.layers.%d.self_attn.%s" % (index, target), wrapper))
    trainable = [p for _, wrapper in attached for p in (wrapper.lora_A, wrapper.lora_B)]
    return attached, trainable, start


def merge_lora(model, attached) -> None:
    """Fusionne ``W += B·A·scaling`` et remet les modules d'origine en place."""
    torch = _torch()
    for name, wrapper in attached:
        with torch.no_grad():
            delta = (wrapper.lora_B @ wrapper.lora_A) * wrapper.scaling
            wrapper.base.weight.add_(delta.to(wrapper.base.weight.dtype))
        parts = name.split(".")
        layer_index = int(parts[2])
        target = parts[-1]
        setattr(model.model.layers[layer_index].self_attn, target, wrapper.base)
