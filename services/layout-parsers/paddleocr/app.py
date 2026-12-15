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
from typing import TYPE_CHECKING, Annotated, Literal

from fastapi import FastAPI, HTTPException, Request, Security
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, FiniteFloat, ValidationError

from layout_schema import Annotation, LayoutMetadata, LayoutResult, SourceRender

if TYPE_CHECKING:
    from paddleocr import LayoutDetection

MODEL = "PP-DocLayoutV2"
MAX_IMAGE_BYTES = 20 * 1024 * 1024
MAX_IMAGE_PIXELS = 24_000_000
Runtime = Literal["cpu", "gpu"]
bearer = HTTPBearer(auto_error=False)
logger = logging.getLogger("uvicorn.error")


class Health(BaseModel):
    model: Literal["PP-DocLayoutV2"] = MODEL
    runtime: Runtime


class PaddleBox(BaseModel):
    coordinate: tuple[FiniteFloat, FiniteFloat, FiniteFloat, FiniteFloat]


class PaddleRegions(BaseModel):
    boxes: list[PaddleBox]


class PaddlePrediction(BaseModel):
    res: PaddleRegions


def map_prediction(raw: object, metadata: LayoutMetadata) -> LayoutResult:
    prediction = PaddlePrediction.model_validate(raw)
    width, height = metadata.sourceRender.page1Pixels
    annotations = []
    for box in prediction.res.boxes:
        left, top, right, bottom = box.coordinate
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
    model: LayoutDetection
    runtime: Runtime

    def predict(
        self, data: bytearray, document_id: str, name: str, source: str,
        render_dpi: int | None,
    ) -> LayoutResult:
        import numpy as np

        try:
            with Image.open(BytesIO(data), formats=["PNG", "JPEG"]) as image:
                width, height = image.size
                if width * height > MAX_IMAGE_PIXELS:
                    raise HTTPException(413, "Image exceeds the 24 megapixel limit")
                with image.convert("RGB") as rgb:
                    bgr = np.asarray(rgb)[:, :, ::-1].copy()
        except Image.DecompressionBombError as error:
            raise HTTPException(413, "Image exceeds the 24 megapixel limit") from error
        except (UnidentifiedImageError, OSError, ValueError) as error:
            raise HTTPException(422, "Invalid PNG or JPEG image") from error

        result, = self.model.predict(bgr, batch_size=1)
        metadata = LayoutMetadata(
            id=document_id, name=name, source=source, pages=1,
            sourceRender=SourceRender(
                page1Pixels=(width, height),
                page1PixelsAt300Dpi=(width, height) if render_dpi == 300 else None,
            ),
        )
        try:
            return map_prediction(result.json, metadata)
        except ValidationError as error:
            logger.error("PP-DocLayoutV2 returned an invalid layout response")
            raise HTTPException(502, "Invalid layout model response") from error


def load_detector() -> LayoutDetector:
    import paddle
    from paddleocr import LayoutDetection

    model_dir = os.environ["LAYOUT_MODEL_DIR"]
    runtime: Runtime = "cpu"
    try:
        if paddle.is_compiled_with_cuda() and paddle.device.cuda.device_count():
            paddle.set_device("gpu:0")
            paddle.ones([1]).numpy()
            runtime = "gpu"
    except Exception:
        logger.warning("CUDA probe failed. Using CPU.", exc_info=True)

    device = "gpu:0" if runtime == "gpu" else "cpu"
    paddle.set_device(device)
    model = LayoutDetection(
        model_name=MODEL, model_dir=model_dir, device=device, enable_mkldnn=False,
    )
    logger.info("%s ready on %s", MODEL, device)
    return LayoutDetector(model, runtime)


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
