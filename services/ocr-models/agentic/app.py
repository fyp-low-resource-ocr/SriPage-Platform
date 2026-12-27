import asyncio
import os
from contextlib import asynccontextmanager
from hmac import compare_digest
from io import BytesIO
from typing import Annotated

import httpx
from fastapi import FastAPI, HTTPException, Request, Security
from fastapi.concurrency import run_in_threadpool
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from PIL import Image

from clients import RegionRecognition
from contracts import Result
from controller import Controller
from model import MODEL, Qwen


@asynccontextmanager
async def lifespan(app):
    for key in ("AGENTIC_API_KEY", "AGENTIC_OCR_KEY", "AGENTIC_LAYOUT_KEY",
                "AGENTIC_OCR_URL", "AGENTIC_LAYOUT_URL"):
        if not os.getenv(key, "").strip():
            raise RuntimeError(f"{key} required")
    app.state.key = os.environ["AGENTIC_API_KEY"].encode()
    app.state.lock = asyncio.Lock()
    app.state.model = await run_in_threadpool(Qwen)
    with httpx.Client(timeout=float(os.getenv("AGENTIC_TOOL_TIMEOUT", "180")),
                      trust_env=False) as client:
        app.state.client = client
        yield


app = FastAPI(title="SriPage Agentic OCR", lifespan=lifespan)
bearer = HTTPBearer(auto_error=False)
formats = {"image/png": "PNG", "image/jpeg": "JPEG"}


@app.get("/health")
def health():
    return {"model": MODEL, "runtime": "gpu"}


def process(data, mime, params):
    try:
        with Image.open(BytesIO(data), formats=[formats[mime]]) as image:
            if image.width * image.height > 24_000_000:
                raise HTTPException(413, "Page exceeds 24 megapixels")
            page = image.convert("RGB")
    except (ValueError, OSError, Image.DecompressionBombError) as exc:
        raise HTTPException(422, "Invalid page") from exc
    with page:
        strategy = RegionRecognition(app.state.client, data, mime, params)
        try:
            return Controller(app.state.model, strategy, page).run()
        except httpx.TimeoutException as exc:
            raise HTTPException(504, "OCR tool timed out") from exc
        except (ValueError, httpx.HTTPError) as exc:
            raise HTTPException(502, "Invalid or unavailable model response") from exc


@app.post("/v1/agentic", response_model_exclude_none=True)
async def agentic(request: Request,
                  credentials: Annotated[HTTPAuthorizationCredentials | None, Security(bearer)],
                  document_id: str, name: str, source: str) -> Result:
    if not credentials or not compare_digest(credentials.credentials.encode(), app.state.key):
        raise HTTPException(401, "Invalid API key")
    mime = request.headers.get("content-type", "").split(";")[0].lower().strip()
    if mime not in formats:
        raise HTTPException(415, "Send a PNG or JPEG page")
    async with app.state.lock:
        data = bytearray()
        async for chunk in request.stream():
            if len(data) + len(chunk) > 20 * 1024 * 1024:
                raise HTTPException(413, "Page exceeds 20 MiB")
            data.extend(chunk)
        params = dict(document_id=document_id, name=name, source=source)
        return await run_in_threadpool(process, bytes(data), mime, params)
