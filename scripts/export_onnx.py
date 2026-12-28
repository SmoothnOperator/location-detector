"""One-time export script: GeoCLIP CLIP vision encoder -> dynamic INT8 ONNX.

Usage:
    python scripts/export_onnx.py
    python scripts/export_onnx.py --output models/geoclip_vision_int8.onnx --verify

Produces an INT8 quantized ONNX model optimized for CPU-only hosts
(Render CPU Docker / Hugging Face Spaces).
"""

from __future__ import annotations

import argparse
from pathlib import Path


DEFAULT_OUTPUT = Path(__file__).resolve().parent.parent / "models" / "geoclip_vision_int8.onnx"


def export_geoclip_vision_int8(output_path: Path = DEFAULT_OUTPUT, verify: bool = False) -> Path:
    import numpy as np
    import torch
    from geoclip import GeoCLIP
    from onnxruntime.quantization import QuantType, quantize_dynamic

    output_path = Path(output_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    fp32_path = output_path.with_name(output_path.stem.replace("_int8", "") + "_fp32.onnx")

    print("Loading GeoCLIP vision encoder on CPU...")
    model = GeoCLIP().cpu().eval()
    vision_encoder = model.image_encoder.eval()

    dummy_input = torch.randn(1, 3, 224, 224, dtype=torch.float32)

    class _VisionWrapper(torch.nn.Module):
        def __init__(self, enc):
            super().__init__()
            self.enc = enc

        def forward(self, pixel_values: torch.Tensor) -> torch.Tensor:
            return self.enc(pixel_values)

    wrapper = _VisionWrapper(vision_encoder).eval()

    print(f"Exporting FP32 ONNX graph -> {fp32_path}")
    torch.onnx.export(
        wrapper,
        dummy_input, # type: ignore
        str(fp32_path),
        export_params=True,
        opset_version=17,
        do_constant_folding=True,
        input_names=["pixel_values"],
        output_names=["image_embeds"],
        dynamic_axes={
            "pixel_values": {0: "batch_size"},
            "image_embeds": {0: "batch_size"},
        },
    )

    print(f"Quantizing dynamically to INT8 -> {output_path}")
    quantize_dynamic(
        model_input=str(fp32_path),
        model_output=str(output_path),
        weight_type=QuantType.QInt8,
    )

    if verify:
        import onnxruntime as ort

        with torch.inference_mode():
            pt_out = wrapper(dummy_input).cpu().numpy()

        sess = ort.InferenceSession(str(output_path), providers=["CPUExecutionProvider"])
        ort_out = sess.run(None, {"pixel_values": dummy_input.numpy()})[0]

        pt_flat = pt_out.reshape(-1)
        ort_flat = ort_out.reshape(-1) # type: ignore
        cos_sim = float(
            np.dot(pt_flat, ort_flat)
            / (np.linalg.norm(pt_flat) * np.linalg.norm(ort_flat) + 1e-12)
        )
        max_diff = float(np.max(np.abs(pt_flat - ort_flat)))
        print(f"Parity check — cosine_similarity={cos_sim:.6f}, max_abs_diff={max_diff:.6f}")

    # Clean up intermediate FP32 graph to keep repo/image slim
    if fp32_path.exists() and fp32_path != output_path:
        fp32_path.unlink()

    print(f"Done: {output_path} ({output_path.stat().st_size / (1024 * 1024):.2f} MB)")
    return output_path


def main() -> None:
    parser = argparse.ArgumentParser(description="Export GeoCLIP vision encoder to INT8 ONNX")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--verify", action="store_true", help="Verify ONNX vs PyTorch parity")
    args = parser.parse_args()
    export_geoclip_vision_int8(output_path=args.output, verify=args.verify)


if __name__ == "__main__":
    main()
