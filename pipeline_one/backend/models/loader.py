import torch
import torch.nn as nn
import torch.nn.functional as F
from torchvision import transforms, models
import timm
from pathlib import Path
from loguru import logger
from core.config import settings
from PIL import Image
import torchvision.transforms.functional as TF

TRANSFORM = transforms.Compose([
    transforms.Resize((224, 224)),
    transforms.ToTensor(),
    transforms.Normalize(
        mean=[0.485, 0.456, 0.406],
        std=[0.229, 0.224, 0.225]
    )
])

def build_architecture(model_type):
    """Build the correct architecture for each model"""
    
    if model_type == 'effort':
        # EfficientNet-B4 based
        model = timm.create_model(
            'efficientnet_b4', 
            pretrained=False, 
            num_classes=1
        )
        return model
    
    elif model_type == 'genconvit_ed':
        # GenConViT Encoder-Decoder
        class GenConViT_ED(nn.Module):
            def __init__(self):
                super().__init__()
                self.backbone = timm.create_model(
                    'convnext_base',
                    pretrained=False,
                    features_only=True
                )
                self.vit = timm.create_model(
                    'vit_base_patch16_224',
                    pretrained=False,
                    num_classes=0
                )
                self.classifier = nn.Sequential(
                    nn.Linear(1024 + 768, 512),
                    nn.ReLU(),
                    nn.Dropout(0.3),
                    nn.Linear(512, 1)
                )
            def forward(self, x):
                cnn_feat = self.backbone(x)[-1]
                cnn_feat = cnn_feat.mean([-2,-1])
                vit_feat = self.vit(x)
                out = self.classifier(
                    torch.cat([cnn_feat, vit_feat], dim=1)
                )
                return out
        return GenConViT_ED()
    
    elif model_type == 'genconvit_vae':
        # GenConViT + VAE
        class GenConViT_VAE(nn.Module):
            def __init__(self):
                super().__init__()
                self.encoder = timm.create_model(
                    'convnext_base',
                    pretrained=False,
                    num_classes=0
                )
                # VAE components
                self.mu_layer     = nn.Linear(1024, 256)
                self.logvar_layer = nn.Linear(1024, 256)
                self.decoder = nn.Sequential(
                    nn.Linear(256, 1024),
                    nn.ReLU(),
                    nn.Linear(1024, 224*224*3),
                    nn.Sigmoid()
                )
                self.classifier = nn.Sequential(
                    nn.Linear(1024 + 256, 512),
                    nn.ReLU(),
                    nn.Linear(512, 1)
                )
            def reparameterize(self, mu, logvar):
                std = torch.exp(0.5 * logvar)
                eps = torch.randn_like(std)
                return mu + eps * std
            def forward(self, x):
                feat   = self.encoder(x)
                mu     = self.mu_layer(feat)
                logvar = self.logvar_layer(feat)
                z      = self.reparameterize(mu, logvar)
                recon  = self.decoder(z)
                cls    = self.classifier(
                    torch.cat([feat, z], dim=1)
                )
                return recon, mu, logvar, cls
        return GenConViT_VAE()
    
    elif model_type == 'lsda':
        # ResNet50 + Domain Adaptation
        class LSDA(nn.Module):
            def __init__(self):
                super().__init__()
                resnet = models.resnet50(pretrained=False)
                self.features = nn.Sequential(
                    *list(resnet.children())[:-1]
                )
                self.domain_adapt = nn.Sequential(
                    nn.Linear(2048, 1024),
                    nn.ReLU(),
                    nn.Dropout(0.5),
                    nn.Linear(1024, 512),
                    nn.ReLU()
                )
                self.classifier = nn.Linear(512, 1)
            def forward(self, x):
                feat = self.features(x).squeeze(2).squeeze(2) if len(self.features(x).shape) == 4 else self.features(x).squeeze()
                if feat.dim() == 1:
                    feat = feat.unsqueeze(0)
                adapted = self.domain_adapt(feat)
                return self.classifier(adapted)
        return LSDA()
    
    return None

def load_model_safe(path, model_type, device):
    """Load any .pth file safely with error handling"""
    # Fix the path to look into the weights directory
    weights_dir = Path(__file__).parent.parent / "weights"
    full_path = weights_dir / path
    
    if not full_path.exists():
        logger.warning(f"File {full_path} not found.")
        return None
    try:
        checkpoint = torch.load(full_path, map_location='cpu')
        
        # Handle different checkpoint formats
        if isinstance(checkpoint, dict):
            if 'model' in checkpoint:
                state_dict = checkpoint['model']
            elif 'state_dict' in checkpoint:
                state_dict = checkpoint['state_dict']
            elif 'model_state_dict' in checkpoint:
                state_dict = checkpoint['model_state_dict']
            else:
                state_dict = checkpoint
        else:
            # Direct model object
            checkpoint.eval()
            return checkpoint.to(device)
            
        # Build architecture and load weights
        model = build_architecture(model_type)
        if model is None:
            return None
            
        model.load_state_dict(state_dict, strict=False)
        model.eval()
        logger.success(f"✅ Loaded {model_type} successfully")
        return model.to(device)
        
    except Exception as e:
        logger.error(f"❌ Failed to load {model_type}: {e}")
        return None

class EnsembleDetector:
    def __init__(self):
        self.device = torch.device(
            settings.DEVICE if torch.cuda.is_available() else "cpu"
        )
        logger.info(f"Loading all 4 models to {self.device}")
        
        self.models = {
            'effort':       load_model_safe('effort_best.pth', 'effort', self.device),
            'genconvit_ed': load_model_safe('genconvit_ed.pth', 'genconvit_ed', self.device),
            'genconvit_vae':load_model_safe('genconvit_vae_inference.pth', 'genconvit_vae', self.device),
            'lsda':         load_model_safe('lsda_best.pth', 'lsda', self.device),
        }
        
        # Keep LSDA specifically exposed if requested by heatmap base, assuming lsda loaded ok
        self.lsda = self.models.get('lsda')

    def _tensor_to_pil(self, tensor: torch.Tensor) -> Image.Image:
        tensor = tensor.to("cpu")
        MEAN = torch.tensor([0.485, 0.456, 0.406]).view(1, 3, 1, 1)
        STD = torch.tensor([0.229, 0.224, 0.225]).view(1, 3, 1, 1)
        unnorm = (tensor * STD) + MEAN
        unnorm = unnorm.squeeze(0).clamp(0, 1)
        return TF.to_pil_image(unnorm)

    def _prepare_input(self, x: torch.Tensor):
        pil_img = self._tensor_to_pil(x)
        return TRANSFORM(pil_img).unsqueeze(0).to(self.device)

    @torch.inference_mode()
    def predict_fast(self, x: torch.Tensor) -> dict:
        img = self._prepare_input(x)
        if self.models.get('lsda') is not None:
            out = self.models['lsda'](img)
            prob_fake = torch.sigmoid(out).item()
        else:
            prob_fake = 0.5
        return {"prob_fake": prob_fake, "model": "fast_mode"}

    @torch.inference_mode()
    def predict(self, x: torch.Tensor) -> dict:
        img = self._prepare_input(x)
        
        scores = {k: None for k in self.models.keys()}
        
        # Effort
        if self.models['effort'] is not None:
            scores['effort'] = torch.sigmoid(self.models['effort'](img)).item()
            
        # GenConViT_ED
        if self.models['genconvit_ed'] is not None:
            scores['genconvit_ed'] = torch.sigmoid(self.models['genconvit_ed'](img)).item()
            
        # GenConViT_VAE
        if self.models['genconvit_vae'] is not None:
            recon, mu, logvar, cls = self.models['genconvit_vae'](img)
            cls_prob = torch.sigmoid(cls).item()
            img_flat = img.view(img.size(0), -1)
            recon_err = F.mse_loss(recon, img_flat).item()
            recon_norm = min(recon_err / 0.1, 1.0)
            final = (cls_prob * 0.75) + (recon_norm * 0.25)
            scores['genconvit_vae'] = min(final, 1.0)
            
        # LSDA
        if self.models['lsda'] is not None:
            scores['lsda'] = torch.sigmoid(self.models['lsda'](img)).item()

        weights = {
            'effort':        0.20,
            'genconvit_ed':  0.25,
            'genconvit_vae': 0.35,
            'lsda':          0.20,
        }
        
        valid = {k: v for k, v in scores.items() if v is not None}
        
        if not valid:
            prob_fake = 0.5
        else:
            total_w = sum(weights[k] for k in valid)
            prob_fake = sum(valid[k] * weights[k] / total_w for k in valid)
            
        # We need four keys explicitly
        model_breakdown = {
            "effort_vit_base": round(scores.get('effort') or 0.0, 4),
            "genconvit_ed": round(scores.get('genconvit_ed') or 0.0, 4),
            "genconvit_vae": round(scores.get('genconvit_vae') or 0.0, 4),
            "lsda_efficientnet_b4": round(scores.get('lsda') or 0.0, 4)
        }
            
        return {
            "prob_fake": prob_fake,
            "cnn_details": model_breakdown,
            "model_breakdown": model_breakdown,
            "ensemble_weights": weights,
            "raw_scores": scores
        }
        
_ensemble: EnsembleDetector | None = None
def get_ensemble() -> EnsembleDetector:
    global _ensemble
    if _ensemble is None:
        logger.info("Initializing EnsembleDetector...")
        _ensemble = EnsembleDetector()
    return _ensemble
