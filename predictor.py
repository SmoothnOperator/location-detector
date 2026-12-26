"""LocationPredictor wrapping GeoCLIP with India-first coordinate filtering."""

from __future__ import annotations

from pathlib import Path
from typing import List, Optional, Tuple, Union

from geo_utils import INDIA_BOUNDS


Prediction = Tuple[float, float, float]  # (lat, lon, probability)


class LocationPredictor:
    """Predict GPS coordinates from a single photo using pretrained GeoCLIP.

    Parameters
    ----------
    region:
        "india" (default) restricts predictions to coordinates within India's
        bounding box. Use "world" to allow global predictions.
    device:
        "cuda", "cpu", or None (auto-select CUDA when available).
    """

    def __init__(self, region: str = "india", device: Optional[str] = None) -> None:
        self.region = region.lower().strip()
        if self.region not in ("india", "world"):
            raise ValueError(f"Unsupported region '{region}'. Choose 'india' or 'world'.")

        import torch
        from geoclip import GeoCLIP

        if device is None:
            self.device = "cuda" if torch.cuda.is_available() else "cpu"
        else:
            self.device = device

        self._torch = torch
        self.model = GeoCLIP().to(self.device)
        self.model.eval()
        if self.device == "cuda":
            torch.backends.cudnn.benchmark = True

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
