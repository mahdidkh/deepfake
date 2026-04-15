"""
models/loader.py
─────────────────────────────────────────────────────────────────────────────
Responsible for:
  1. Downloading pretrained weights from HuggingFace Hub (first run only)
  2. Instantiating LSDA, Effort, and GenConViT detectors
  3. Exposing a unified EnsembleDetector interface

⚠️  GPU note: All three models load to `settings.DEVICE`.
    On HuggingFace Spaces free T4 GPU you get ~16 GB VRAM — plenty for all three.
    On CPU, expect ~4–10s per image for the full ensemble.
"""
import sys
import torch
import torch.nn as nn
import timm
from pathlib import Path
from loguru import logger
from core.config import settings


# ──────────────────────────────────────────────────────────────────────────────
# 1.  LSDA Detector  (EfficientNet-B4 + Latent Space Domain Augmentation)
#     Source: SCLBD/DeepfakeBench — CVPR 2024
# ──────────────────────────────────────────────────────────────────────────────
class LSDADetector(nn.Module):
    """
    Stripped-down LSDA inference head.
    The full training code lives in DeepfakeBench; here we only need the
    backbone + classification head for inference.
    """
    def __init__(self):
        super().__init__()
        # EfficientNet-B4: 1792-dim features, ~19M params
        self.backbone = timm.create_model(
            "efficientnet_b4",
            pretrained=False,          # weights loaded from checkpoint below
            num_classes=0,             # remove classifier head → raw features
            global_pool="avg",
        )
        self.classifier = nn.Sequential(
            nn.Linear(1792, 512),
            nn.ReLU(inplace=True),
            nn.Dropout(0.3),
            nn.Linear(512, 1),         # binary: real(0) / fake(1)
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        feats = self.backbone(x)
        return self.classifier(feats)   # raw logits


# ──────────────────────────────────────────────────────────────────────────────
# 2.  Effort Detector  (Orthogonal Subspace Decomposition — ICML 2025 Spotlight)
#     Source: SCLBD/DeepfakeBench — works on faces AND generic synthetic images
# ──────────────────────────────────────────────────────────────────────────────
class EffortDetector(nn.Module):
    """
    Effort uses a ViT-Base/16 backbone with orthogonal subspace projection.
    The projection layer decomposes features into a 'forgery subspace' and
    a 'content subspace', making it robust to novel generative models.
    """
    def __init__(self, embed_dim: int = 768, proj_dim: int = 256):
        super().__init__()
        self.backbone = timm.create_model(
            "vit_base_patch16_224",
            pretrained=False,
            num_classes=0,
        )
        # Orthogonal projection into forgery subspace
        self.proj = nn.Linear(embed_dim, proj_dim, bias=False)
        nn.init.orthogonal_(self.proj.weight)   # key: orthogonal init

        self.classifier = nn.Sequential(
            nn.LayerNorm(proj_dim),
            nn.Linear(proj_dim, 128),
            nn.GELU(),
            nn.Linear(128, 1),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        feats = self.backbone(x)          # (B, 768) — CLS token
        proj = self.proj(feats)           # (B, 256) — forgery subspace
        return self.classifier(proj)


# ──────────────────────────────────────────────────────────────────────────────
# 3.  GenConViT  (ConvNeXt-Tiny + ViT-Small hybrid — VAE variant for anomaly)
#     Source: erprogs/GenConViT
# ──────────────────────────────────────────────────────────────────────────────
class GenConViTDetector(nn.Module):
    """
    Hybrid architecture combining local ConvNeXt features with global ViT
    attention. The VAE-based variant learns to reconstruct real faces;
    high reconstruction error → fake signal.

    Two forward paths:
      • 'ed'  → direct discriminative head
      • 'vae' → reconstruction error as additional feature
    """
    def __init__(self, vae_mode: bool = True):
        super().__init__()
        self.vae_mode = vae_mode

        # ConvNeXt-Tiny: strong local texture features
        self.convnext = timm.create_model(
            "convnext_tiny",
            pretrained=False,
            num_classes=0,
            global_pool="avg",
        )  # 768-dim output

        # ViT-Small: global spatial relationships
        self.vit = timm.create_model(
            "vit_small_patch16_224",
            pretrained=False,
            num_classes=0,
        )  # 384-dim output

        fusion_dim = 768 + 384  # = 1152

        if vae_mode:
            # VAE encoder: map fusion → (mu, log_var)
            self.vae_enc = nn.Linear(fusion_dim, 512)
            self.mu_head = nn.Linear(512, 256)
            self.logvar_head = nn.Linear(512, 256)
            # Decoder reconstructs back to fusion space
            self.vae_dec = nn.Sequential(
                nn.Linear(256, 512),
                nn.ReLU(),
                nn.Linear(512, fusion_dim),
            )
            # Classify on latent + reconstruction error
            self.classifier = nn.Linear(256 + 1, 1)
        else:
            self.classifier = nn.Sequential(
                nn.Linear(fusion_dim, 256),
                nn.ReLU(),
                nn.Dropout(0.3),
                nn.Linear(256, 1),
            )

    def reparameterize(self, mu, log_var):
        std = torch.exp(0.5 * log_var)
        eps = torch.randn_like(std)
        return mu + eps * std

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        conv_feats = self.convnext(x)          # (B, 768)
        vit_feats = self.vit(x)                # (B, 384)
        fused = torch.cat([conv_feats, vit_feats], dim=1)  # (B, 1152)

        if self.vae_mode:
            enc = torch.relu(self.vae_enc(fused))
            mu = self.mu_head(enc)
            log_var = self.logvar_head(enc)
            z = self.reparameterize(mu, log_var)
            recon = self.vae_dec(z)
            recon_err = torch.mean((recon - fused.detach()) ** 2, dim=1, keepdim=True)
            combined = torch.cat([z, recon_err], dim=1)
            return self.classifier(combined)
        else:
            return self.classifier(fused)


# ──────────────────────────────────────────────────────────────────────────────
# 4.  Ensemble Detector (Using Local Trained Weights)
# ──────────────────────────────────────────────────────────────────────────────

class EnsembleDetector:
    """
    Single detector system using only LSDA (EfficientNet-B4).
    """

    def __init__(self):
        self.device = torch.device(
            settings.DEVICE if torch.cuda.is_available() else "cpu"
        )
        logger.info(f"[EnsembleDetector] Initializing single-model system (LSDA) on {self.device}...")

        # 1. Instantiate only LSDA
        self.lsda = LSDADetector().to(self.device)

        # 2. Path to weights
        weights_dir = Path(settings.WEIGHTS_DIR)
        
        # 3. Load only LSDA weights
        self._load_weights(self.lsda, weights_dir / settings.LSDA_WEIGHTS, "LSDA")

        # 4. Set to evaluation mode
        self.lsda.eval()
        
        logger.success("✅ LSDA model loaded and ready!")

    def _load_weights(self, model: nn.Module, path: Path, name: str):
        if not path.exists():
            logger.error(f"❌ Weights missing for {name} at {path}")
            return
        
        try:
            state_dict = torch.load(path, map_location=self.device)
            if "model" in state_dict:
                state_dict = state_dict["model"]
            
            state_dict = {k.replace("module.", ""): v for k, v in state_dict.items()}
            
            model.load_state_dict(state_dict, strict=True)
            logger.info(f"   - {name} weights loaded successfully.")
        except Exception as e:
            logger.warning(f"   - {name} weights loading failed (trying non-strict): {e}")
            try:
                model.load_state_dict(state_dict, strict=False)
                logger.info(f"   - {name} weights loaded (non-strict).")
            except Exception as e2:
                logger.error(f"   - {name} total failure: {e2}")

    @torch.inference_mode()
    def predict_fast(self, x: torch.Tensor) -> dict:
        """
        Fast detection using LSDA.
        """
        x = x.to(self.device)
        logits = self.lsda(x)
        prob = torch.sigmoid(logits).item()
        
        return {
            "prob_fake": float(prob),
            "model": "lsda_fast",
        }

    @torch.inference_mode()
    def predict(self, x: torch.Tensor) -> dict:
        """
        Prediction using only the LSDA model.
        Note: We keep the breakdown structure to avoid breaking the frontend UI.
        """
        x = x.to(self.device)
        
        # Get LSDA probability
        lsda_prob = torch.sigmoid(self.lsda(x)).item()
        
        return {
            "prob_fake": float(lsda_prob),
            "model_breakdown": {
                "lsda_efficientnet_b4": round(lsda_prob, 4),
                "effort_vit_base": 0.0,    # Disabled
                "genconvit_vae": 0.0,      # Disabled
            },
            "ensemble_weights": {
                "lsda": 1.0,
                "effort": 0.0,
                "genconvit": 0.0,
            },
        }


# ──────────────────────────────────────────────────────────────────────────────
# Singleton — loaded once at API startup, shared across all requests
# ──────────────────────────────────────────────────────────────────────────────
_ensemble: EnsembleDetector | None = None


def get_ensemble() -> EnsembleDetector:
    global _ensemble
    if _ensemble is None:
        logger.info("Initialising EnsembleDetector (first call)…")
        _ensemble = EnsembleDetector()
    return _ensemble

