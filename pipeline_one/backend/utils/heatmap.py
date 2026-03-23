"""
utils/heatmap.py
─────────────────────────────────────────────────────────────────────────────
Generates GradCAM saliency heatmaps from the LSDA (EfficientNet-B4) backbone.
The heatmap highlights WHICH image regions contributed most to the "fake" decision.

This is one of our original differentiating features: showing users exactly
where the model "spotted" the manipulation (e.g., eye blending, hair boundary,
lighting inconsistencies).
"""
import io
import base64
import torch
import numpy as np
from PIL import Image
import torch.nn.functional as F
from loguru import logger


def _get_lsda_target_layer(lsda_model):
    """Return the last convolutional block of EfficientNet-B4 for GradCAM."""
    # timm EfficientNet: backbone.blocks[-1] is the final MBConv block
    return lsda_model.backbone.blocks[-1]


class GradCAMHeatmap:
    """
    Implements GradCAM for a target layer.

    Usage:
        gcam = GradCAMHeatmap(lsda_model)
        heatmap_b64 = gcam.generate(tensor, original_pil)
    """

    def __init__(self, model):
        self.model = model
        self.target_layer = _get_lsda_target_layer(model)
        self._gradients = None
        self._activations = None
        self._register_hooks()

    def _register_hooks(self):
        def forward_hook(module, input, output):
            self._activations = output.detach()

        def backward_hook(module, grad_input, grad_output):
            self._gradients = grad_output[0].detach()

        self.target_layer.register_forward_hook(forward_hook)
        self.target_layer.register_full_backward_hook(backward_hook)

    def generate(self, tensor: torch.Tensor, original_pil: Image.Image) -> str:
        """
        Args:
            tensor       — (1, 3, H, W) preprocessed input on model's device
            original_pil — original PIL image for overlay sizing

        Returns:
            base64-encoded PNG of the heatmap overlaid on the original image
        """
        self.model.zero_grad()
        tensor.requires_grad_(True)

        logit = self.model(tensor)          # (1, 1)
        score = torch.sigmoid(logit).squeeze()
        score.backward()

        # ── GradCAM computation ───────────────────────────────────────────
        grads = self._gradients                     # (1, C, h, w)
        acts = self._activations                    # (1, C, h, w)

        weights = grads.mean(dim=[2, 3], keepdim=True)  # Global Average Pool
        cam = (weights * acts).sum(dim=1, keepdim=True) # (1, 1, h, w)
        cam = F.relu(cam)

        # Upsample to original image size
        orig_w, orig_h = original_pil.size
        cam = F.interpolate(cam, size=(orig_h, orig_w), mode="bilinear", align_corners=False)
        cam = cam.squeeze().cpu().numpy()

        # Normalise to [0, 1]
        if cam.max() > cam.min():
            cam = (cam - cam.min()) / (cam.max() - cam.min())
        else:
            cam = np.zeros_like(cam)

        # ── Overlay on original image ─────────────────────────────────────
        heatmap_rgb = _apply_colormap(cam)              # (H, W, 3) uint8
        orig_arr = np.array(original_pil.convert("RGB"))
        blended = (0.55 * orig_arr + 0.45 * heatmap_rgb).astype(np.uint8)

        # Encode to base64 PNG
        pil_out = Image.fromarray(blended)
        buf = io.BytesIO()
        pil_out.save(buf, format="PNG", optimize=True)
        return base64.b64encode(buf.getvalue()).decode("utf-8")


def _apply_colormap(cam: np.ndarray) -> np.ndarray:
    """Apply a red→yellow colormap: high activation = red, low = dark blue."""
    import cv2
    cam_uint8 = (cam * 255).astype(np.uint8)
    heatmap_bgr = cv2.applyColorMap(cam_uint8, cv2.COLORMAP_JET)
    return cv2.cvtColor(heatmap_bgr, cv2.COLOR_BGR2RGB)
