import asyncio
from contextlib import asynccontextmanager
from hmac import compare_digest
from math import ceil, floor
import os
from typing import Annotated

from fastapi import FastAPI, HTTPException, Request, Security
from fastapi.concurrency import run_in_threadpool
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from PIL import Image
from pydantic import ValidationError
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException

from layout_schema import LayoutResult
from model import ADAPTER_REPO, MODEL_NAME, load_transcriber

MAX_IMAGE_BYTES = 50 * 1024 * 1024
MAX_LAYOUT_BYTES = 2 * 1024 * 1024
MAX_IMAGE_PIXELS = 24_000_000
IMAGE_FORMATS = {"image/png": "PNG", "image/jpeg": "JPEG"}
bearer = HTTPBearer(auto_error=False)


def transcribe_page(image_file, image_format, annotations, transcribe):
    try:
        with Image.open(image_file, formats=[image_format]) as image:
            if image.width * image.height > MAX_IMAGE_PIXELS:
                raise HTTPException(413, "Image exceeds the 24 megapixel limit")
            page = image.convert("RGB")
    except Image.DecompressionBombError as error:
        raise HTTPException(413, "Image exceeds the 24 megapixel limit") from error
    except (OSError, ValueError) as error:
        raise HTTPException(422, "Invalid page image") from error

    with page:
        width, height = page.size
        for annotation in annotations:
            left, top, right, bottom = annotation.bbox
            with page.crop((
                floor(left * width / 1000),
                floor(top * height / 1000),
                ceil(right * width / 1000),
                ceil(bottom * height / 1000),
            )) as crop:
                annotation.text = transcribe(crop)


def transcribe_layout(image_file: UploadFile, layout: LayoutResult, transcribe):
    if layout.metadata.pages != 1:
        raise HTTPException(422, "A page image requires a single-page layout")

    for annotation in layout.annotations:
        left, top, right, bottom = annotation.bbox
        if annotation.page != 1 or left >= right or top >= bottom:
            raise HTTPException(
                422,
                f"Invalid page or bounding box for annotation {annotation.id}",
            )

    transcribe_page(
        image_file.file,
        IMAGE_FORMATS[image_file.content_type],
        layout.annotations,
        transcribe,
    )
    return layout


@asynccontextmanager
async def lifespan(app: FastAPI):
    key = os.environ.get("OCR_API_KEY", "")
    if not key.strip():
        raise RuntimeError("OCR_API_KEY is required")
    app.state.api_key = key.encode()
    app.state.transcriber = await run_in_threadpool(load_transcriber)
    app.state.inference_lock = asyncio.Lock()
    yield


app = FastAPI(title="SriPage Surya OCR-2", lifespan=lifespan)


@app.get("/health")
async def health():
    return {"model": MODEL_NAME, "adapter": ADAPTER_REPO, "runtime": "gpu"}


@app.post(
    "/v1/ocr",
    response_model_exclude_none=True,
    openapi_extra={"requestBody": {"required": True, "content": {"multipart/form-data": {
        "schema": {
            "type": "object",
            "required": ["document", "layout"],
            "properties": {
                "document": {"type": "string", "format": "binary"},
                "layout": {"type": "string", "description": "Schema 1.1 single-page layout JSON"},
            },
        },
    }}}},
)
async def ocr(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Security(bearer)],
) -> LayoutResult:
    if credentials is None or not compare_digest(
        credentials.credentials.encode(), request.app.state.api_key,
    ):
        raise HTTPException(401, "Invalid API key", headers={"WWW-Authenticate": "Bearer"})

    if request.headers.get("content-type", "").split(";", 1)[0].strip().lower() != "multipart/form-data":
        raise HTTPException(415, "Send the page image and layout as multipart form data")

    received = 0

    async def bounded_receive():
        nonlocal received
        message = await request.receive()
        received += len(message.get("body", b""))
        if received > MAX_IMAGE_BYTES + MAX_LAYOUT_BYTES + 65536:
            raise MultiPartException("OCR request exceeds the upload limit")
        return message

    bounded_request = Request(request.scope, bounded_receive)
    async with bounded_request.form(
        max_files=1, max_fields=1, max_part_size=MAX_LAYOUT_BYTES,
    ) as form:
        image_file, raw_layout = form.get("document"), form.get("layout")
        if not isinstance(image_file, UploadFile) or not isinstance(raw_layout, str):
            raise HTTPException(422, "Provide one page image and a layout JSON field")
        if image_file.content_type not in IMAGE_FORMATS:
            raise HTTPException(415, "Send a PNG or JPEG page image")
        if image_file.size is not None and image_file.size > MAX_IMAGE_BYTES:
            raise HTTPException(413, "Page image exceeds the 50 MiB limit")
        try:
            layout = LayoutResult.model_validate_json(raw_layout)
        except ValidationError as error:
            raise HTTPException(422, "Invalid schema 1.1 layout JSON") from error

        async with request.app.state.inference_lock:
            return await run_in_threadpool(
                transcribe_layout,
                image_file,
                layout,
                request.app.state.transcriber,
            )
