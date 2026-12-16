from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from dataclasses import dataclass
from hmac import compare_digest
from io import BytesIO
import logging
from math import ceil, floor
import os
from typing import Any, Annotated, Literal

from fastapi import FastAPI, HTTPException, Request, Security
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, FiniteFloat, TypeAdapter, ValidationError

from layout_schema import Annotation, LayoutMetadata, LayoutResult, SourceRender

MODEL = "dots.ocr"
PROMPT = (
    "Detect the document layout in reading order. Return only a JSON array of "
    "objects with bbox [x1, y1, x2, y2] in image pixels and category "
    "(Caption, Footnote, Formula, List-item, Page-footer, Page-header, Picture, "
    "Section-header, Table, Text, or Title). Do not transcribe the text."
)
MAX_IMAGE_BYTES = 20 * 1024 * 1024
MAX_IMAGE_PIXELS = 24_000_000
Runtime = Literal["cpu", "gpu"]
bearer = HTTPBearer(auto_error=False)
logger = logging.getLogger("uvicorn.error")


class Health(BaseModel):
    model: Literal["dots.ocr"] = MODEL
    runtime: Runtime


class Region(BaseModel):
    bbox: tuple[FiniteFloat, FiniteFloat, FiniteFloat, FiniteFloat]


regions = TypeAdapter(list[Region])


def map_prediction(raw: str, metadata: LayoutMetadata, width: int, height: int) -> LayoutResult:
    # DotsOCR uses pixels in the processor's resized image.
    annotations = []
    for box in regions.validate_json(raw):
        left, top, right, bottom = box.bbox
        left, right = max(0, left), min(width, right)
        top, bottom = max(0, top), min(height, bottom)
        if left >= right or top >= bottom:
            continue
        order = len(annotations) + 1
        annotations.append(Annotation(
            id=f"p1-r{order:03}", page=1, readingOrder=order,
            label="Handwritten text", text="",
            bbox=(floor(left / width * 1000), floor(top / height * 1000),
                  ceil(right / width * 1000), ceil(bottom / height * 1000)),
        ))
    return LayoutResult(metadata=metadata, annotations=annotations)


@dataclass
class LayoutDetector:
    model: Any
    processor: Any
    runtime: Runtime

    def infer(self, image: Image.Image) -> tuple[str, int, int]:
        import torch

        # Bound the vision attention cost on large PDF renders.
        image.thumbnail((1120, 1120), Image.Resampling.LANCZOS)
        messages = [{"role": "user", "content": [
            {"type": "image", "image": image},
            {"type": "text", "text": PROMPT},
        ]}]
        text = self.processor.apply_chat_template(
            messages, tokenize=False, add_generation_prompt=True,
        )
        inputs = self.processor(text=[text], images=[image], return_tensors="pt")
        _, rows, columns = inputs.image_grid_thw[0].tolist()
        patch_size = self.processor.image_processor.patch_size
        inputs = inputs.to(self.model.device)
        with torch.inference_mode():
            output = self.model.generate(**inputs, max_new_tokens=8192, do_sample=False)
        generated = output[:, inputs.input_ids.shape[1]:]
        raw, = self.processor.batch_decode(generated, skip_special_tokens=True)
        return raw, columns * patch_size, rows * patch_size

    def predict(
        self, data: bytearray, document_id: str, name: str, source: str,
        render_dpi: int | None,
    ) -> LayoutResult:
        try:
            with Image.open(BytesIO(data), formats=["PNG", "JPEG"]) as image:
                width, height = image.size
                if width * height > MAX_IMAGE_PIXELS:
                    raise HTTPException(413, "Image exceeds the 24 megapixel limit")
                if min(width, height) < 28 or max(width, height) > 200 * min(width, height):
                    raise HTTPException(422, "Unsupported page dimensions")
                rgb = image.convert("RGB")
        except Image.DecompressionBombError as error:
            raise HTTPException(413, "Image exceeds the 24 megapixel limit") from error
        except (UnidentifiedImageError, OSError, ValueError) as error:
            raise HTTPException(422, "Invalid PNG or JPEG image") from error

        with rgb:
            raw, model_width, model_height = self.infer(rgb)
        metadata = LayoutMetadata(
            id=document_id, name=name, source=source, pages=1,
            sourceRender=SourceRender(
                page1Pixels=(width, height),
                page1PixelsAt300Dpi=(width, height) if render_dpi == 300 else None,
            ),
        )
        try:
            return map_prediction(raw, metadata, model_width, model_height)
        except ValidationError as error:
            logger.error("dots.ocr returned an invalid layout response")
            raise HTTPException(502, "Invalid layout model response") from error


def load_detector() -> LayoutDetector:
    import torch
    from transformers import AutoModelForCausalLM, AutoProcessor

    model_dir = os.environ["LAYOUT_MODEL_DIR"]
    runtime: Runtime = "cpu"
    if torch.cuda.is_available():
        try:
            torch.ones(1, device="cuda").item()
            runtime = "gpu"
        except RuntimeError:
            logger.warning("CUDA probe failed. Using CPU.", exc_info=True)

    device = "cuda" if runtime == "gpu" else "cpu"
    dtype = torch.float32
    if runtime == "gpu":
        dtype = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
    elif os.environ.get("LAYOUT_CPU_DTYPE") == "bfloat16":
        dtype = torch.bfloat16
    processor = AutoProcessor.from_pretrained(model_dir, trust_remote_code=True)
    model = AutoModelForCausalLM.from_pretrained(
        model_dir, trust_remote_code=True, torch_dtype=dtype,
        attn_implementation="eager", device_map={"": device},
    ).eval()
    logger.info("%s ready on %s", MODEL, device)
    return LayoutDetector(model, processor, runtime)


@asynccontextmanager
async def lifespan(app: FastAPI):
    key = os.environ.get("LAYOUT_API_KEY", "")
    if not key.strip():
        raise RuntimeError("LAYOUT_API_KEY is required")
    app.state.api_key = key.encode()
    with ThreadPoolExecutor(max_workers=1) as executor:
        app.state.executor = executor
        app.state.detector = await asyncio.get_running_loop().run_in_executor(
            executor, load_detector,
        )
        yield


app = FastAPI(title="SriPage Layout Parser", lifespan=lifespan)


@app.get("/health")
async def health(request: Request) -> Health:
    return Health(runtime=request.app.state.detector.runtime)


@app.post(
    "/v1/layout",
    response_model_exclude_none=True,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                media_type: {"schema": {"type": "string", "format": "binary"}}
                for media_type in ("image/png", "image/jpeg")
            },
        },
    },
)
async def layout(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Security(bearer)],
    document_id: str = "page-1",
    name: str = "Page 1",
    source: str | None = None,
    render_dpi: int | None = None,
) -> LayoutResult:
    if credentials is None or not compare_digest(
        credentials.credentials.encode(), request.app.state.api_key,
    ):
        raise HTTPException(401, "Invalid API key", headers={"WWW-Authenticate": "Bearer"})

    media_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if media_type not in ("image/png", "image/jpeg"):
        raise HTTPException(415, "Send a PNG or JPEG page image")

    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > MAX_IMAGE_BYTES:
            raise HTTPException(413, "Image exceeds the 20 MiB limit")
        data.extend(chunk)

    return await asyncio.get_running_loop().run_in_executor(
        request.app.state.executor, request.app.state.detector.predict, data,
        document_id, name, source or ("page.png" if media_type == "image/png" else "page.jpg"),
        render_dpi,
    )
