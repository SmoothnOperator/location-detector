"""LocationPredictor wrapping GeoCLIP with India-first filtering, CUDA diagnostics,
and automatic ONNX Runtime (INT8) CPU fallback.
"""

from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple, Union

from geo_utils import INDIA_BOUNDS

logger = logging.getLogger(__name__)

DEFAULT_ONNX_PATH = Path(__file__).parent / "models" / "geoclip_vision_int8.onnx"
Prediction = Tuple[float, float, float]  # (lat, lon, probability)


def is_onnx_available() -> bool:
    """Return True if `onnxruntime` can be imported."""
    try:
        import onnxruntime  # noqa: F401

        return True
    except Exception:
        return False


def get_cuda_diagnostics(onnx_model_path: Path = DEFAULT_ONNX_PATH) -> Dict[str, Any]:
    """Inspect PyTorch CUDA availability, environment variables, and ONNX INT8 fallback status."""
    cuda_visible = os.environ.get("CUDA_VISIBLE_DEVICES")
    onnx_ok = is_onnx_available()
    onnx_exists = Path(onnx_model_path).exists()

    diag: Dict[str, Any] = {
        "torch_importable": False,
        "torch_version": None,
        "cuda_available": False,
        "cuda_version": None,
        "cuda_visible_devices": cuda_visible,
        "gpu_name": None,
        "vram_gb": None,
        "onnx_available": onnx_ok,
        "onnx_model_exists": onnx_exists,
        "onnx_model_path": str(onnx_model_path),
        "recommended_backend": "onnx_int8" if (onnx_ok and onnx_exists) else "pytorch_cpu",
        "diagnosis": "",
    }

    try:
        import torch

        diag["torch_importable"] = True
        diag["torch_version"] = str(getattr(torch, "__version__", "unknown"))
        diag["cuda_version"] = getattr(torch.version, "cuda", None)
        cuda_ok = bool(torch.cuda.is_available())
        diag["cuda_available"] = cuda_ok
        if cuda_ok:
            diag["gpu_name"] = torch.cuda.get_device_name(0)
            diag["vram_gb"] = round(
                torch.cuda.get_device_properties(0).total_memory / (1024**3), 1
            )
            diag["recommended_backend"] = "cuda_fp16"
            diag["diagnosis"] = f"CUDA FP16 ready on {diag['gpu_name']}"
        else:
            if cuda_visible is not None and cuda_visible.strip() in ("", "-1", "none"):
                diag["diagnosis"] = (
                    f"CUDA disabled via CUDA_VISIBLE_DEVICES={cuda_visible!r}."
                )
            elif diag["cuda_version"] is None:
                diag["diagnosis"] = (
                    "CPU-only PyTorch build detected (torch.version.cuda is None)."
                )
            else:
                diag["diagnosis"] = (
                    f"PyTorch {diag['torch_version']} has CUDA {diag['cuda_version']} "
                    "but torch.cuda.is_available() is False — check NVIDIA driver/container runtime."
                )
    except Exception as exc:
        diag["diagnosis"] = f"PyTorch unavailable: {exc}"

    return diag


def cosine_parity(vec_a, vec_b) -> float:
    """Compute cosine similarity between two 1-D embedding arrays/tensors."""
    import numpy as np

    a = np.asarray(vec_a, dtype=np.float64).reshape(-1)
    b = np.asarray(vec_b, dtype=np.float64).reshape(-1)
    denom = float(np.linalg.norm(a) * np.linalg.norm(b))
    if denom == 0.0:
        return 0.0
    return float(np.dot(a, b) / denom)


class LocationPredictor:
    """Predict GPS coordinates from a single photo using pretrained GeoCLIP.

    Auto-selects CUDA FP16 when an NVIDIA GPU is available, and automatically
    uses an `onnxruntime.InferenceSession` (INT8) on CPU-only hosts when
    `models/geoclip_vision_int8.onnx` is present.
    """

    def __init__(
        self,
        region: str = "india",
        device: Optional[str] = None,
        onnx_model_path: Optional[Union[str, Path]] = None,
    ) -> None:
        self.region = region.lower().strip()
        if self.region not in ("india", "world"):
            raise ValueError(f"Unsupported region '{region}'. Choose 'india' or 'world'.")

        self.onnx_model_path = Path(onnx_model_path) if onnx_model_path else DEFAULT_ONNX_PATH
        self.cuda_diagnostic = get_cuda_diagnostics(self.onnx_model_path)
        logger.info(
            "CUDA diagnostic: available=%s cuda_version=%s CUDA_VISIBLE_DEVICES=%r diagnosis=%s",
            self.cuda_diagnostic["cuda_available"],
            self.cuda_diagnostic["cuda_version"],
            self.cuda_diagnostic["cuda_visible_devices"],
            self.cuda_diagnostic["diagnosis"],
        )

        import torch
        from geoclip import GeoCLIP

        if device is None:
            self.device = "cuda" if torch.cuda.is_available() else "cpu"
        else:
            self.device = device

        self._torch = torch
        self._onnx_session = None
        self.inference_backend = "cuda_fp16" if self.device == "cuda" else "pytorch_cpu"

        self.model = GeoCLIP().to(self.device)
        self.model.eval()
        if self.device == "cuda":
            torch.backends.cudnn.benchmark = True
        elif self.onnx_model_path.exists() and is_onnx_available():
            try:
                import onnxruntime as ort

                self._onnx_session = ort.InferenceSession(
                    str(self.onnx_model_path),
                    providers=["CPUExecutionProvider"],
                )
                self.inference_backend = "onnx_int8"
                logger.info("Activated ONNX Runtime INT8 CPU session: %s", self.onnx_model_path)
            except Exception as exc:
                logger.warning("Failed to initialize ONNX INT8 session: %s", exc)
                self._onnx_session = None

        # Filter GeoCLIP's candidate GPS gallery to India when region == "india"
        if self.region == "india":
            self._filter_gallery_to_india()

    def _filter_gallery_to_india(self) -> None:
        torch = self._torch
        gallery = self.model.gps_gallery  # shape: (N, 2) -> (lat, lon)
        lats = gallery[:, 0]
        lons = gallery[:, 1]
        mask = (
            (lats >= INDIA_BOUNDS["lat_min"])
            & (lats <= INDIA_BOUNDS["lat_max"])
            & (lons >= INDIA_BOUNDS["lon_min"])
            & (lons <= INDIA_BOUNDS["lon_max"])
        )
        filtered = gallery[mask]
        if filtered.shape[0] == 0:
            raise RuntimeError("No candidate coordinates found inside INDIA_BOUNDS.")
        self.model.gps_gallery = filtered.to(self.device)

    def _predict_with_onnx(self, image_path: str, top_k: int) -> List[Prediction]:
        """Run GeoCLIP vision encoder via ONNX Runtime INT8 session against gallery embeddings."""
        import numpy as np
        from PIL import Image

        torch = self._torch
        if self._onnx_session is None:
            raise RuntimeError("ONNX session is not initialized")

        with Image.open(image_path) as pil_img:
            img_rgb = pil_img.convert("RGB")
        # Use GeoCLIP's built-in image preprocessor when available
        img_encoder = self.model.image_encoder
        if hasattr(img_encoder, "preprocess_image"):
            pixel_tensor = img_encoder.preprocess_image(img_rgb)
        else:
            resized = img_rgb.resize((224, 224))
            arr = np.asarray(resized, dtype=np.float32) / 255.0
            arr = np.transpose(arr, (2, 0, 1))[None, ...]
            pixel_tensor = torch.from_numpy(arr)

        if pixel_tensor.ndim == 3:
            pixel_tensor = pixel_tensor.unsqueeze(0)
        ort_inputs = {"pixel_values": pixel_tensor.detach().cpu().numpy().astype(np.float32)}
        img_embed_np = self._onnx_session.run(None, ort_inputs)[0]
        img_embed = torch.from_numpy(img_embed_np).to(self.device)
        img_embed = img_embed / img_embed.norm(dim=-1, keepdim=True).clamp(min=1e-12)

        with torch.inference_mode():
            gps_gallery = self.model.gps_gallery.to(self.device)
            loc_embeds = self.model.location_encoder(gps_gallery)
            loc_embeds = loc_embeds / loc_embeds.norm(dim=-1, keepdim=True).clamp(min=1e-12)
            logit_scale = self.model.logit_scale.exp() if hasattr(self.model, "logit_scale") else 100.0
            logits = logit_scale * (img_embed @ loc_embeds.T)
            probs = torch.softmax(logits, dim=-1).squeeze(0)
            k = min(int(top_k), int(probs.shape[0]))
            top_probs, top_idx = torch.topk(probs, k=k)

        return [
            (
                float(gps_gallery[int(i)][0]),
                float(gps_gallery[int(i)][1]),
                float(p),
            )
            for p, i in zip(top_probs, top_idx)
        ]

    def predict(
        self,
        image: Union[str, Path, "PIL.Image.Image"],
        top_k: int = 5,
    ) -> List[Prediction]:
        """Return top-k (lat, lon, probability) predictions for a single image."""
        import tempfile
        from PIL import Image, ImageOps

        torch = self._torch
        temp_path: Optional[Path] = None

        try:
            if isinstance(image, (str, Path)):
                # Auto-rotate smartphone JPEGs using EXIF orientation tag
                with Image.open(image) as img:
                    oriented = ImageOps.exif_transpose(img).convert("RGB")
                    with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False) as tmp:
                        temp_path = Path(tmp.name)
                    oriented.save(temp_path, format="JPEG", quality=95)
                image_path = str(temp_path)
            elif isinstance(image, Image.Image):
                with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False) as tmp:
                    temp_path = Path(tmp.name)
                ImageOps.exif_transpose(image).convert("RGB").save(
                    temp_path, format="JPEG", quality=95
                )
                image_path = str(temp_path)
            else:
                raise TypeError("image must be a file path or PIL.Image.Image")

            if self._onnx_session is not None and self.device != "cuda":
                try:
                    return self._predict_with_onnx(image_path, top_k=top_k)
                except Exception as exc:
                    logger.warning("ONNX INT8 inference failed, falling back to PyTorch CPU: %s", exc)

            with torch.inference_mode():
                if self.device == "cuda":
                    with torch.amp.autocast("cuda", dtype=torch.float16):
                        top_pred_gps, top_pred_prob = self.model.predict(
                            image_path, top_k=top_k
                        )
                else:
                    top_pred_gps, top_pred_prob = self.model.predict(
                        image_path, top_k=top_k
                    )

            results: List[Prediction] = []
            for gps, prob in zip(top_pred_gps, top_pred_prob):
                lat = float(gps[0])
                lon = float(gps[1])
                p = float(prob)
                results.append((lat, lon, p))
            return results
        finally:
            if temp_path is not None and temp_path.exists():
                temp_path.unlink(missing_ok=True)
