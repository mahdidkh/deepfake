"""
models/loader.py  — VERSION CORRIGEE
Utilise vraiment LSDA + Effort + GenConViT avec tes poids locaux.
"""
import sys
import torch
import torch.nn as nn
import timm
from pathlib import Path
from loguru import logger
from core.config import settings


# ─────────────────────────────────────────────────────
# 1. LSDA — EfficientNet-B4
# ─────────────────────────────────────────────────────
class LSDADetector(nn.Module):
    def __init__(self):
        super().__init__()
        self.backbone = timm.create_model(
            "efficientnet_b4",
            pretrained=False,
            num_classes=0,
            global_pool="avg",
        )
        self.classifier = nn.Sequential(
            nn.Linear(1792, 512),
            nn.ReLU(inplace=True),
            nn.Dropout(0.3),
            nn.Linear(512, 1),
        )

    def forward(self, x):
        return self.classifier(self.backbone(x))


# ─────────────────────────────────────────────────────
# 2. Effort — ViT-Base/16
# ─────────────────────────────────────────────────────
class EffortDetector(nn.Module):
    def __init__(self, embed_dim=768, proj_dim=256):
        super().__init__()
        self.backbone = timm.create_model(
            "vit_base_patch16_224",
            pretrained=False,
            num_classes=0,
        )
        self.proj = nn.Linear(embed_dim, proj_dim, bias=False)
        nn.init.orthogonal_(self.proj.weight)
        self.classifier = nn.Sequential(
            nn.LayerNorm(proj_dim),
            nn.Linear(proj_dim, 128),
            nn.GELU(),
            nn.Linear(128, 1),
        )

    def forward(self, x):
        return self.classifier(self.proj(self.backbone(x)))


# ─────────────────────────────────────────────────────
# 3. GenConViT — ConvNeXt + ViT + VAE
# ─────────────────────────────────────────────────────
class GenConViTDetector(nn.Module):
    def __init__(self):
        super().__init__()
        self.convnext = timm.create_model(
            "convnext_tiny", pretrained=False,
            num_classes=0, global_pool="avg",
        )
        self.vit = timm.create_model(
            "vit_small_patch16_224", pretrained=False,
            num_classes=0,
        )
        fusion_dim = 768 + 384
        self.vae_enc    = nn.Linear(fusion_dim, 512)
        self.mu_head    = nn.Linear(512, 256)
        self.logvar_head= nn.Linear(512, 256)
        self.vae_dec    = nn.Sequential(
            nn.Linear(256, 512), nn.ReLU(),
            nn.Linear(512, fusion_dim),
        )
        self.classifier = nn.Linear(256 + 1, 1)

    def reparameterize(self, mu, lv):
        return mu + torch.exp(0.5 * lv) * torch.randn_like(mu)

    def forward(self, x):
        fused = torch.cat([self.convnext(x), self.vit(x)], dim=1)
        enc   = torch.relu(self.vae_enc(fused))
        mu, lv = self.mu_head(enc), self.logvar_head(enc)
        z     = self.reparameterize(mu, lv)
        recon_err = torch.mean((self.vae_dec(z) - fused.detach())**2,
                               dim=1, keepdim=True)
        return self.classifier(torch.cat([z, recon_err], dim=1))


# ─────────────────────────────────────────────────────
# Helper : charger un checkpoint proprement
# ─────────────────────────────────────────────────────
def _load_weights(model: nn.Module, path: str, device: str) -> nn.Module:
    path = Path(path)
    if not path.exists():
        raise FileNotFoundError(f"Poids introuvables : {path}")

    ckpt = torch.load(path, map_location=device)

    # Le checkpoint peut être un dict imbriqué ou directement un state_dict
    if isinstance(ckpt, dict):
        state = (
            ckpt.get("model_state_dict")
            or ckpt.get("state_dict")
            or ckpt.get("model")
            or ckpt          # si c'est directement le state_dict
        )
    else:
        state = ckpt

    missing, unexpected = model.load_state_dict(state, strict=False)
    if missing:
        logger.warning(f"  Clés manquantes ({len(missing)}) : {missing[:3]}…")
    if unexpected:
        logger.warning(f"  Clés inattendues ({len(unexpected)}): {unexpected[:3]}…")

    return model.to(device).eval()


# ─────────────────────────────────────────────────────
# 4. EnsembleDetector — les VRAIS 3 modèles
# ─────────────────────────────────────────────────────
class EnsembleDetector:

    # Poids du vote pondéré
    W_LSDA   = 0.40
    W_EFFORT = 0.35
    W_GENCON = 0.25

    def __init__(self):
        dev = "cuda" if torch.cuda.is_available() else "cpu"
        self.device = dev
        logger.info(f"[EnsembleDetector] device = {dev}")

        # Chemins vers tes fichiers .pth
        w_dir = Path("weights")
        lsda_path   = w_dir / "lsda_best.pth"
        effort_path = w_dir / "effort_best.pth"
        gencon_path = w_dir / "genconvit_vae_inference.pth"

        logger.info("Chargement LSDA…")
        self.lsda = _load_weights(LSDADetector(), str(lsda_path), dev)
        logger.success("✅ LSDA chargé")

        logger.info("Chargement Effort…")
        self.effort = _load_weights(EffortDetector(), str(effort_path), dev)
        logger.success("✅ Effort chargé")

        logger.info("Chargement GenConViT…")
        self.genconvit = _load_weights(GenConViTDetector(), str(gencon_path), dev)
        logger.success("✅ GenConViT chargé")

    # ── Tier-1 : LSDA seul, rapide ──────────────────
    @torch.inference_mode()
    def predict_fast(self, x: torch.Tensor) -> dict:
        x = x.to(self.device)
        prob = torch.sigmoid(self.lsda(x)).item()
        return {"prob_fake": round(prob, 4), "tier": 1, "model": "lsda"}

    # ── Tier-2 : ensemble complet ────────────────────
    @torch.inference_mode()
    def predict(self, x: torch.Tensor) -> dict:
        x = x.to(self.device)

        s_lsda   = torch.sigmoid(self.lsda(x)).item()
        s_effort = torch.sigmoid(self.effort(x)).item()
        s_gencon = torch.sigmoid(self.genconvit(x)).item()

        # Vote pondéré
        prob = (s_lsda   * self.W_LSDA
              + s_effort * self.W_EFFORT
              + s_gencon * self.W_GENCON)

        return {
            "prob_fake": round(prob, 4),
            "tier": 2,
            "model_breakdown": {
                "lsda_efficientnet_b4": round(s_lsda,   4),
                "effort_vit_base":      round(s_effort, 4),
                "genconvit_vae":        round(s_gencon, 4),
            },
            "ensemble_weights": {
                "lsda":      self.W_LSDA,
                "effort":    self.W_EFFORT,
                "genconvit": self.W_GENCON,
            },
        }


# ─────────────────────────────────────────────────────
# Singleton
# ─────────────────────────────────────────────────────
_ensemble: EnsembleDetector | None = None

def get_ensemble() -> EnsembleDetector:
    global _ensemble
    if _ensemble is None:
        logger.info("Initialisation EnsembleDetector…")
        _ensemble = EnsembleDetector()
    return _ensemble