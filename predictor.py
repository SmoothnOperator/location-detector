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
MAX_SAFE_TOP_K = 10
MAX_TOP_K = MAX_SAFE_TOP_K
MAX_BATCH_SIZE = 8
MAX_INFER_IMAGE_SIDE = int(os.getenv("MAX_INFER_IMAGE_SIDE", "1024"))
MAX_INFER_IMAGE_PIXELS = int(os.getenv("MAX_IMAGE_PIXELS", "25000000"))

Prediction = Tuple[float, float, float]  # (lat, lon, probability)


def validate_batch_size(batch_size: int) -> int:
    """Validate batch size is an integer within 1..MAX_BATCH_SIZE."""
    if isinstance(batch_size, bool) or not isinstance(batch_size, int):
        raise ValueError(f"batch_size must be an integer, got {type(batch_size).__name__}")
    if batch_size < 1 or batch_size > MAX_BATCH_SIZE:
        raise ValueError(
            f"batch_size must be between 1 and {MAX_BATCH_SIZE}, got {batch_size}"
        )
    return batch_size


def clear_gpu_cache_safe() -> bool:
    """Safely release cached CUDA memory when CUDA is available."""
    try:
        import torch

        if torch.cuda.is_available():
            torch.cuda.empty_cache()
            return True
    except Exception as exc:
        logger.debug("clear_gpu_cache_safe skipped: %s", exc)
    return False


def safe_torch_load(path: str | Path, *, map_location: str = "cpu") -> Any:
    """Load model weights safely, preferring safetensors and enforcing weights_only=True.

    Never falls back to unsafe ``weights_only=False`` pickle deserialization.
    Raises ``RuntimeError`` if the installed PyTorch build lacks ``weights_only=True``.
    """
    target = Path(path)
    is_st = target.suffix.lower() == ".safetensors"
    sibling_st = target.with_suffix(".safetensors")
    st_path: Optional[Path] = target if is_st else (sibling_st if sibling_st.exists() else None)

    if st_path is not None:
        try:
            from safetensors.torch import load_file
        except ImportError as exc:
            if is_st:
                raise RuntimeError(
                    "safetensors is required to load .safetensors model files."
                ) from exc
            logger.warning(
                "Sibling safetensors found (%s) but safetensors is not installed; falling back to weights_only torch.load",
                st_path,
            )
        else:
            return load_file(str(st_path), device=str(map_location))

    import torch

    try:
        return torch.load(str(target), map_location=map_location, weights_only=True)
    except TypeError as exc:
        if "weights_only" in str(exc):
            raise RuntimeError(
                "Installed PyTorch does not support weights_only=True; refusing unsafe pickle load."
            ) from exc
        raise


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

    Hardens checkpoint loading by setting ``TORCH_FORCE_WEIGHTS_ONLY_LOAD=1``
    before importing ``torch`` / ``geoclip``.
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

        # Defensive hardening against unsafe pickle deserialization inside third-party loaders.
        os.environ.setdefault("TORCH_FORCE_WEIGHTS_ONLY_LOAD", "1")
        logger.info(
            "Model loading hardening active: TORCH_FORCE_WEIGHTS_ONLY_LOAD=%s",
            os.environ.get("TORCH_FORCE_WEIGHTS_ONLY_LOAD"),
        )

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
        self._cached_loc_embeds = None
        self._cached_loc_key = None
        self.inference_backend = "cuda_fp16" if self.device == "cuda" else "pytorch_cpu"

        # Sensible CPU thread cap to avoid thread thrashing on 2-4 core i3 laptops
        if self.device != "cuda":
            try:
                cpu_threads = max(1, min(4, int(os.environ.get("TORCH_NUM_THREADS", os.cpu_count() or 2))))
                torch.set_num_threads(cpu_threads)
            except Exception as exc:
                logger.debug("Skipped torch.set_num_threads tuning: %s", exc)

        self.model = GeoCLIP().to(self.device)
        self.model.eval()
        if self.device == "cuda":
            torch.backends.cudnn.benchmark = True
        elif self.onnx_model_path.exists() and is_onnx_available():
            try:
                import onnxruntime as ort

                sess_opts = self._build_onnx_session_options(ort)
                self._onnx_session = ort.InferenceSession(
                    str(self.onnx_model_path),
                    sess_options=sess_opts,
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

    @staticmethod
    def _build_onnx_session_options(ort):
        """Configure ONNX Runtime CPU session options for low-latency inference."""
        if not hasattr(ort, "SessionOptions"):
            return None
        opts = ort.SessionOptions()
        if hasattr(ort, "GraphOptimizationLevel"):
            opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        if hasattr(ort, "ExecutionMode"):
            opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        raw_threads = os.environ.get("ONNX_INTRA_OP_THREADS")
        if raw_threads and raw_threads.isdigit():
            intra_threads = max(1, int(raw_threads))
        else:
            intra_threads = max(1, min(4, os.cpu_count() or 2))
        opts.intra_op_num_threads = intra_threads
        opts.inter_op_num_threads = 1
        return opts

    def _ensure_loc_embeds(self):
        """Compute and cache normalized GPS gallery embeddings once per gallery shape.

        Eliminates re-running GeoCLIP's location_encoder on ~100k coordinates on
        every CPU scan while keeping mathematically identical predictions.
        """
        torch = self._torch
        gps_gallery = self.model.gps_gallery.to(self.device)
        cache_key = (str(self.device), tuple(gps_gallery.shape), self.region)
        cached = getattr(self, "_cached_loc_embeds", None)
        if cached is not None and getattr(self, "_cached_loc_key", None) == cache_key:
            return gps_gallery, cached

        with torch.inference_mode():
            loc_embeds = self.model.location_encoder(gps_gallery)
            loc_embeds = loc_embeds / loc_embeds.norm(dim=-1, keepdim=True).clamp(min=1e-12)
        self._cached_loc_embeds = loc_embeds
        self._cached_loc_key = cache_key
        return gps_gallery, loc_embeds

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

        # Optionally merge extra India coordinates exported from GeoNames/PIN/OSV-5M
        extra_path = Path(__file__).parent / "data" / "india_gallery_extra.csv"
        if extra_path.exists():
            try:
                import csv

                seen = {
                    (round(float(r[0]), 3), round(float(r[1]), 3))
                    for r in filtered.detach().cpu().tolist()
                }
                extras = []
                with extra_path.open("r", encoding="utf-8") as f:
                    for row in csv.DictReader(f):
                        try:
                            elat = float(row["lat"])
                            elon = float(row["lon"])
                        except (KeyError, TypeError, ValueError):
                            continue
                        if (
                            INDIA_BOUNDS["lat_min"] <= elat <= INDIA_BOUNDS["lat_max"]
                            and INDIA_BOUNDS["lon_min"] <= elon <= INDIA_BOUNDS["lon_max"]
                        ):
                            key = (round(elat, 3), round(elon, 3))
                            if key not in seen:
                                seen.add(key)
                                extras.append([elat, elon])
                if extras:
                    extra_tensor = torch.tensor(extras, dtype=filtered.dtype)
                    filtered = torch.cat([filtered.cpu(), extra_tensor], dim=0)
            except Exception:
                pass

        self.model.gps_gallery = filtered.to(self.device)
        # Invalidate cached gallery embeddings so they match the filtered gallery
        self._cached_loc_embeds = None
        self._cached_loc_key = None

    def _preprocess_image_tensor(self, image_path: str):
        """Load and preprocess an image using GeoCLIP's encoder transform."""
        import numpy as np
        from PIL import Image

        torch = self._torch
        with Image.open(image_path) as pil_img:
            img_rgb = pil_img.convert("RGB")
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
        return pixel_tensor

    def _rank_against_gallery(self, img_embed, top_k: int) -> List[Prediction]:
        torch = self._torch
        img_embed = img_embed.to(self.device)
        img_embed = img_embed / img_embed.norm(dim=-1, keepdim=True).clamp(min=1e-12)
        with torch.inference_mode():
            gps_gallery, loc_embeds = self._ensure_loc_embeds()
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

    def _predict_with_onnx(self, image_path: str, top_k: int) -> List[Prediction]:
        """Run GeoCLIP vision encoder via ONNX Runtime INT8 session against cached gallery embeddings."""
        import numpy as np

        torch = self._torch
        if self._onnx_session is None:
            raise RuntimeError("ONNX session is not initialized")

        pixel_tensor = self._preprocess_image_tensor(image_path)
        ort_inputs = {"pixel_values": pixel_tensor.detach().cpu().numpy().astype(np.float32)}
        img_embed_np = self._onnx_session.run(None, ort_inputs)[0]
        img_embed = torch.from_numpy(img_embed_np)
        return self._rank_against_gallery(img_embed, top_k=top_k)

    def _predict_with_cached_pytorch_cpu(self, image_path: str, top_k: int) -> List[Prediction]:
        """Run PyTorch CPU vision encoder once and match against cached gallery embeddings."""
        torch = self._torch
        pixel_tensor = self._preprocess_image_tensor(image_path).to(self.device)
        with torch.inference_mode():
            img_embed = self.model.image_encoder(pixel_tensor)
        return self._rank_against_gallery(img_embed, top_k=top_k)

    def predict(
        self,
        image: Union[str, Path, "PIL.Image.Image"],
        top_k: int = 5,
    ) -> List[Prediction]:
        """Return top-k (lat, lon, probability) predictions for a single image."""
        import tempfile
        import uuid
        import warnings
        from PIL import Image, ImageOps

        if isinstance(top_k, bool) or not isinstance(top_k, int):
            raise ValueError(f"top_k must be an integer, got {type(top_k).__name__}")
        clamped_top_k = max(1, min(top_k, MAX_TOP_K))
        if clamped_top_k != top_k:
            logger.warning("Clamped top_k from %s to %s (allowed 1..%s)", top_k, clamped_top_k, MAX_TOP_K)

        torch = self._torch
        temp_path: Optional[Path] = None

        try:
            try:
                with warnings.catch_warnings():
                    warnings.simplefilter("error", Image.DecompressionBombWarning)
                    if isinstance(image, (str, Path)):
                        with Image.open(image) as img:
                            width, height = img.size
                            if width <= 0 or height <= 0:
                                raise ValueError(f"Invalid image dimensions: {width}x{height}")
                            if width * height > MAX_INFER_IMAGE_PIXELS:
                                raise ValueError(
                                    f"Image exceeds inference pixel limit ({width * height} > {MAX_INFER_IMAGE_PIXELS})"
                                )
                            oriented = ImageOps.exif_transpose(img).convert("RGB")
                    elif isinstance(image, Image.Image):
                        width, height = image.size
                        if width <= 0 or height <= 0:
                            raise ValueError(f"Invalid image dimensions: {width}x{height}")
                        if width * height > MAX_INFER_IMAGE_PIXELS:
                            raise ValueError(
                                f"Image exceeds inference pixel limit ({width * height} > {MAX_INFER_IMAGE_PIXELS})"
                            )
                        oriented = ImageOps.exif_transpose(image).convert("RGB")
                    else:
                        raise TypeError("image must be a file path or PIL.Image.Image")
            except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
                raise ValueError(f"Image rejected as decompression bomb: {exc}") from exc

            if max(oriented.size) > MAX_INFER_IMAGE_SIDE:
                oriented.thumbnail(
                    (MAX_INFER_IMAGE_SIDE, MAX_INFER_IMAGE_SIDE),
                    Image.Resampling.LANCZOS,
                )

            temp_path = Path(tempfile.gettempdir()) / f"geoclip_infer_{uuid.uuid4().hex}.jpg"
            fd = os.open(str(temp_path), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "wb") as tmp:
                oriented.save(tmp, format="JPEG", quality=95)
            image_path = str(temp_path)

            if self._onnx_session is not None and self.device != "cuda":
                try:
                    return self._predict_with_onnx(image_path, top_k=clamped_top_k)
                except Exception as exc:
                    logger.warning("ONNX INT8 inference failed, falling back to PyTorch CPU: %s", exc)

            try:
                with torch.inference_mode():
                    if self.device == "cuda":
                        with torch.amp.autocast("cuda", dtype=torch.float16):
                            top_pred_gps, top_pred_prob = self.model.predict(
                                image_path, top_k=clamped_top_k
                            )
                    else:
                        if hasattr(self.model, "location_encoder") and hasattr(self.model, "image_encoder") and hasattr(self.model, "gps_gallery"):
                            return self._predict_with_cached_pytorch_cpu(
                                image_path, top_k=clamped_top_k
                            )
                        top_pred_gps, top_pred_prob = self.model.predict(
                            image_path, top_k=clamped_top_k
                        )
            except RuntimeError as exc:
                logger.warning("Inference RuntimeError (%s); clearing GPU cache safely", exc)
                clear_gpu_cache_safe()
                raise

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
