# Agentic OCR

The worker renders each PDF page or submits an uploaded PNG or JPEG to the private Agentic service. Its versioned system prompt is in `prompt-v1.txt`. The controller uses a local Qwen2.5-VL-7B-Instruct-AWQ model, CPU PaddleOCR and the existing GPU Surya OCR 2 service. Model inference and document processing stay on your infrastructure.

## Full stack

Use a Linux AMD64 machine with NVIDIA Container Toolkit and the driver required by Surya. Follow the root README for the full stack environment. Set a fresh `AGENTIC_API_KEY` using `openssl rand -hex 32` and set `AGENTIC_IMAGE_TAG` to the published release. From the repository root, with the full stack settings in .env, run

```sh
docker compose -f docker-compose.full.yml --profile agentic up -d
docker compose -f docker-compose.full.yml --profile agentic ps
```

The profile adds a private model service. The default stack does not start it or require its key. Wait for Agentic to become healthy before submitting Agentic jobs. The worker remains available to other methods if this model is offline.

## Separate deployment

From this directory copy .env.example to .env for a local build, or .env.prod.example to .env for a published image. Enter a private bind address, a new bearer key, and the complete URLs and bearer keys of both existing services. Replace the example hostnames with private addresses reachable from the container. Separate Compose projects do not share DNS by default. Use HTTPS for traffic crossing untrusted networks.

```sh
docker compose up --build -d
# For the published image instead
docker compose -f compose.prod.yml up -d
```

Set `AGENTIC_URL=http://MODEL_PRIVATE_IP:8003/v1/agentic` and `AGENTIC_PRIVATE_KEY` in the worker environment and recreate the worker. The default document deadline is 3600000 ms. `AGENTIC_TOOL_TIMEOUT` controls individual Paddle and Surya network timeouts in seconds.

On first startup, cache the checkpoint in the persistent model volume. After provisioning, set `HF_HUB_OFFLINE=1` for Agentic. Preload the existing Surya model and adapter separately. An absolute local checkpoint path can be used for `AGENTIC_MODEL` with a matching volume mount. No external model API is needed.

## Verification

For the standalone service, with the API key exported, run

```sh
curl -fsS http://127.0.0.1:8003/health
curl -fsS -H "Authorization: Bearer $AGENTIC_API_KEY" -H "Content-Type: image/png" \
  --data-binary '@../surya-ocr2/sample input/page.png' \
  'http://127.0.0.1:8003/v1/agentic?document_id=sample&name=page.png&source=page.png'
```

The endpoint accepts one page up to 20 MiB and 24 megapixels. Its JSON contains a strict schema 1.1 layout and a separate agentic audit. The worker aggregates these under `fields.layout` and `fields.agentic`. Each trace is keyed by the final region ID. Historical IDs refer to intermediate snapshots. Classification confidence is a model estimate. OCR confidence is absent when Surya supplies none. Unresolved annotations set `reviewRequired`. Only Surya produces transcription text.

For CPU-only contract tests, use Python 3.11 with FastAPI, Pydantic 2, httpx and Pillow installed. Run from this directory

```sh
PYTHONPATH=../../layout-parsers/paddleocr python -m unittest -v
```

## Shared 16 GB GPU

Use one worker with WORKER_CONCURRENCY=1 and one Agentic process. The controller serializes pages, uses greedy decoding and pauses Qwen inference during Surya calls. Both models remain resident by default. Other workers or direct clients can still create concurrent load. Monitor peak memory with `nvidia-smi -l 1` during startup and repeated runs of printed Sinhala, handwriting, tables and multi-page scans. Check labels, reading order, clipped vowel marks, review flags and history against the page preview. Verify VLM jobs independently.

For tight memory budgets set `AGENTIC_CPU_OFFLOAD=1` to move the vision encoder to CPU during Surya calls, and reduce `AGENTIC_MAX_PIXELS` or `AGENTIC_MAX_NEW_TOKENS`. Measure again on the target card. Actual capacity depends on checkpoint, driver and workload.

Each page has a 64-generation budget by default. Incomplete mandatory classification fails the job. Missing feedback marks affected regions for review. Each region lineage has at most three correction attempts. The current recognition strategy sends whole regions to Surya. A future strategy can subdivide them into lines, words and character units inside `recognize_text` while preserving the controller and wire format.
