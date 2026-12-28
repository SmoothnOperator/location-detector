"""Unit tests for zero-downgrade CPU inference optimizations in predictor.py."""

from __future__ import annotations

import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np
import torch
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import predictor


class _FakeLocationEncoder:
    def __init__(self) -> None:
        self.calls = 0

    def __call__(self, gallery: torch.Tensor) -> torch.Tensor:
        self.calls += 1
        # Deterministic embedding matrix (N, 4)
        base = torch.stack(
            [
                gallery[:, 0] / 90.0,
                gallery[:, 1] / 180.0,
                torch.ones(gallery.shape[0]),
                torch.zeros(gallery.shape[0]),
            ],
            dim=-1,
        )
        return base


class _FakeImageEncoder:
    def __init__(self) -> None:
        self.calls = 0

    def __call__(self, pixel_tensor: torch.Tensor) -> torch.Tensor:
        self.calls += 1
        # Points strongly toward India coordinates (~20, 77)
        return torch.tensor([[20.0 / 90.0, 77.0 / 180.0, 1.0, 0.0]], dtype=torch.float32)


class _FakeModel:
    def __init__(self) -> None:
        self.location_encoder = _FakeLocationEncoder()
        self.image_encoder = _FakeImageEncoder()
        self.gps_gallery = torch.tensor(
            [
                [51.50, -0.12],  # London (outside India)
                [28.61, 77.21],  # Delhi (inside India)
                [19.07, 72.88],  # Mumbai (inside India)
                [35.68, 139.65], # Tokyo (outside India)
            ],
            dtype=torch.float32,
        )
        self.logit_scale = torch.tensor(np.log(10.0), dtype=torch.float32)


class _FakeOnnxSession:
    def __init__(self) -> None:
        self.calls = 0

    def run(self, _outputs, _inputs):
        self.calls += 1
        return [np.array([[28.61 / 90.0, 77.21 / 180.0, 1.0, 0.0]], dtype=np.float32)]


class TestPredictorCpuOptimizations(unittest.TestCase):
    def _make_predictor(self, region: str = "world") -> predictor.LocationPredictor:
        p = object.__new__(predictor.LocationPredictor)
        p._torch = torch
        p.device = "cpu"
        p.region = region
        p.model = _FakeModel()
        p._onnx_session = None
        p._cached_loc_embeds = None
        p._cached_loc_key = None
        return p

    def _write_temp_jpeg(self) -> Path:
        fd, name = tempfile.mkstemp(suffix=".jpg")
        os.close(fd)
        path = Path(name)
        Image.new("RGB", (64, 64), color=(80, 120, 160)).save(path, format="JPEG")
        return path

    def test_onnx_caches_gallery_embeddings_across_scans(self) -> None:
        p = self._make_predictor()
        p._onnx_session = _FakeOnnxSession()
        img_path = self._write_temp_jpeg()
        try:
            res1 = p._predict_with_onnx(str(img_path), top_k=2)
            res2 = p._predict_with_onnx(str(img_path), top_k=2)
            self.assertEqual(len(res1), 2)
            self.assertEqual(res1, res2)
            # Gallery encoder MUST run only once across repeated scans
            self.assertEqual(p.model.location_encoder.calls, 1)
            self.assertEqual(p._onnx_session.calls, 2)
            # Top match should be Delhi (~28.61, 77.21)
            self.assertAlmostEqual(res1[0][0], 28.61, places=2)
            self.assertAlmostEqual(res1[0][1], 77.21, places=2)
        finally:
            img_path.unlink(missing_ok=True)

    def test_pytorch_cpu_path_reuses_cached_gallery_embeddings(self) -> None:
        p = self._make_predictor()
        img_path = self._write_temp_jpeg()
        try:
            res1 = p.predict(img_path, top_k=2)
            res2 = p.predict(img_path, top_k=2)
            self.assertEqual(res1, res2)
            self.assertEqual(p.model.location_encoder.calls, 1)
            self.assertEqual(p.model.image_encoder.calls, 2)
        finally:
            img_path.unlink(missing_ok=True)

    def test_filter_gallery_to_india_invalidates_cached_embeddings(self) -> None:
        p = self._make_predictor(region="india")
        _gallery1, embeds1 = p._ensure_loc_embeds()
        self.assertEqual(embeds1.shape[0], 4)
        self.assertEqual(p.model.location_encoder.calls, 1)

        orig_exists = Path.exists
        with patch.object(
            Path,
            "exists",
            autospec=True,
            side_effect=lambda self_path: False
            if self_path.name == "india_gallery_extra.csv"
            else orig_exists(self_path),
        ):
            p._filter_gallery_to_india()
        self.assertIsNone(p._cached_loc_embeds)
        gallery2, embeds2 = p._ensure_loc_embeds()
        self.assertEqual(gallery2.shape[0], 2)
        self.assertEqual(embeds2.shape[0], 2)
        self.assertEqual(p.model.location_encoder.calls, 2)

    def test_build_onnx_session_options_enables_all_optimizations(self) -> None:
        class _FakeOpts:
            def __init__(self) -> None:
                self.graph_optimization_level = None
                self.execution_mode = None
                self.intra_op_num_threads = None
                self.inter_op_num_threads = None

        fake_ort = SimpleNamespace(
            SessionOptions=_FakeOpts,
            GraphOptimizationLevel=SimpleNamespace(ORT_ENABLE_ALL="ALL"),
            ExecutionMode=SimpleNamespace(ORT_SEQUENTIAL="SEQ"),
        )
        with patch.dict("os.environ", {"ONNX_INTRA_OP_THREADS": "3"}, clear=False):
            opts = predictor.LocationPredictor._build_onnx_session_options(fake_ort)
        self.assertEqual(opts.graph_optimization_level, "ALL")
        self.assertEqual(opts.execution_mode, "SEQ")
        self.assertEqual(opts.intra_op_num_threads, 3)
        self.assertEqual(opts.inter_op_num_threads, 1)


if __name__ == "__main__":
    unittest.main()
