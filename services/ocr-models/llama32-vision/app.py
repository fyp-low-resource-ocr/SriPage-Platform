import asyncio
from collections import defaultdict
from contextlib import asynccontextmanager
from hmac import compare_digest
from math import ceil, floor
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from typing import Annotated

from fastapi import FastAPI, HTTPException, Request, Security
from fastapi.concurrency import run_in_threadpool
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from PIL import Image
from pydantic import ValidationError
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException

from layout_schema import LayoutResult
from model import MODEL_NAME, load_transcriber

MAX_DOCUMENT_BYTES = 50 * 1024 * 1024
MAX_LAYOUT_BYTES = 2 * 1024 * 1024
MAX_IMAGE_PIXELS = 24_000_000
IMAGE_FORMATS = {"image/png": "PNG", "image/jpeg": "JPEG"}
bearer = HTTPBearer(auto_error=False)


def run_pdf_command(args: list[str]) -> str:
    try:
        return subprocess.run(
            args, capture_output=True, text=True, check=True, timeout=30,
            env={**os.environ, "LC_ALL": "C"},
        ).stdout
    except subprocess.TimeoutExpired as error:
        raise HTTPException(422, "PDF rendering time limit exceeded") from error
    except subprocess.CalledProcessError as error:
        raise HTTPException(422, "Could not read or render the PDF") from error


def transcribe_page(source, image_format, regions, transcribe):
    try:
        with Image.open(source, formats=[image_format]) as image:
            if image.width * image.height > MAX_IMAGE_PIXELS:
                raise HTTPException(413, "Image exceeds the 24 megapixel limit")
            page = image.convert("RGB")
    except Image.DecompressionBombError as error:
        raise HTTPException(413, "Image exceeds the 24 megapixel limit") from error
    except (OSError, ValueError) as error:
        raise HTTPException(422, "Invalid page image") from error

    with page:
        width, height = page.size
        for region in regions:
            left, top, right, bottom = region.bbox
            with page.crop((
                floor(left * width / 1000), floor(top * height / 1000),
                ceil(right * width / 1000), ceil(bottom * height / 1000),
            )) as crop:
                region.text = transcribe(crop)


def transcribe_document(document: UploadFile, layout: LayoutResult, transcribe):
    regions = defaultdict(list)
    for region in layout.annotations:
        left, top, right, bottom = region.bbox
        if region.page > layout.metadata.pages or left >= right or top >= bottom:
            raise HTTPException(422, f"Invalid page or bounding box for region {region.id}")
        regions[region.page].append(region)

    if document.content_type in IMAGE_FORMATS:
        if layout.metadata.pages != 1:
            raise HTTPException(422, "An image requires a single-page layout")
        transcribe_page(document.file, IMAGE_FORMATS[document.content_type], regions[1], transcribe)
        return layout

    with TemporaryDirectory(prefix="sripage-ocr-") as directory:
        source = Path(directory) / "document.pdf"
        with source.open("wb") as target:
            while chunk := document.file.read(1024 * 1024):
                target.write(chunk)
        info = run_pdf_command(["pdfinfo", str(source)])
        pages = re.search(r"^Pages:\s+(\d+)$", info, re.MULTILINE)
        if not pages or int(pages[1]) != layout.metadata.pages:
            raise HTTPException(422, "PDF page count does not match the layout")
        prefix = Path(directory) / "page"
        for page, page_regions in sorted(regions.items()):
            run_pdf_command([
                "pdftoppm", "-f", str(page), "-l", str(page), "-scale-to", "2400",
                "-singlefile", "-png", str(source), str(prefix),
            ])
            transcribe_page(prefix.with_suffix(".png"), "PNG", page_regions, transcribe)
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


app = FastAPI(title="SriPage Handwritten OCR", lifespan=lifespan)


@app.get("/health")
async def health():
    return {"model": MODEL_NAME, "runtime": "gpu"}


@app.post(
    "/v1/ocr",
    response_model_exclude_none=True,
    openapi_extra={"requestBody": {"required": True, "content": {"multipart/form-data": {
        "schema": {
            "type": "object",
            "required": ["document", "layout"],
            "properties": {
                "document": {"type": "string", "format": "binary"},
                "layout": {"type": "string", "description": "Schema 1.1 layout JSON"},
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
        raise HTTPException(415, "Send the document and layout as multipart form data")

    # Bound the entire multipart stream before Starlette spools file parts to disk.
    received = 0

    async def bounded_receive():
        nonlocal received
        message = await request.receive()
        received += len(message.get("body", b""))
        if received > MAX_DOCUMENT_BYTES + MAX_LAYOUT_BYTES + 65536:
            raise MultiPartException("OCR request exceeds the upload limit")
        return message

    bounded_request = Request(request.scope, bounded_receive)
    async with bounded_request.form(max_files=1, max_fields=1, max_part_size=MAX_LAYOUT_BYTES) as form:
        document, raw_layout = form.get("document"), form.get("layout")
        if not isinstance(document, UploadFile) or not isinstance(raw_layout, str):
            raise HTTPException(422, "Provide a document file and a layout JSON field")
        if document.content_type not in (*IMAGE_FORMATS, "application/pdf"):
            raise HTTPException(415, "Send a PDF, PNG or JPEG document")
        if document.size is not None and document.size > MAX_DOCUMENT_BYTES:
            raise HTTPException(413, "Document exceeds the 50 MiB limit")
        try:
            layout = LayoutResult.model_validate_json(raw_layout)
        except ValidationError as error:
            raise HTTPException(422, "Invalid schema 1.1 layout JSON") from error

        async with request.app.state.inference_lock:
            return await run_in_threadpool(
                transcribe_document, document, layout, request.app.state.transcriber,
            )
