# SriPage

SriPage is a local-first PDF parsing demo. The browser uploads PDFs directly to Silo, the API records a job in PostgreSQL and queues it in Redis/BullMQ, and a separate worker runs the selected parser.

See [DEVELOPMENT.md](./DEVELOPMENT.md) for the complete developer runbook, API-only workflow, Silo and Redis inspection commands, database queries, troubleshooting, and parser extension guide.

See the [standalone PaddleOCR layout parser](./services/layout-parsers/paddleocr/README.md) to run PP-DocLayoutV2 and capture its inference output. Each layout parser has its own directory under `services/layout-parsers/`. See the [Sinhala handwriting OCR service](./services/ocr-models/llama32-vision/README.md) to transcribe the detected regions with the Llama 3.2 Vision adapter.

For VLM jobs, set `VLM_LAYOUT_PARSER_MODEL=PP-DocLayoutV2`, `VLM_LAYOUT_PARSER_URL` to the service's full `/v1/layout` URL, and `VLM_LAYOUT_PARSER_PRIVATE_KEY` to its bearer key. Use `backend/.env` for a local worker or the deployment `.env` for the containerized worker. Use a URL reachable from the worker. A native worker needs Poppler’s `pdfinfo` and `pdftoppm` on its PATH. The native API also needs `pdftoppm` for VLM page previews. The backend image includes both tools.

The worker renders PDFs in page order and sends JPEG and PNG uploads directly as single pages. It saves annotations under `fields.layout` in the result JSON. OCR is a later step, so PaddleOCR layout annotations have empty text.

## Development

Follow [DEV.md](./DEV.md) to start PostgreSQL, Silo, Redis, and dummy model endpoints in Docker and run the frontend, backend, and worker in separate terminals.

## Production

Push to `main` to publish `sripage-frontend` and `sripage-backend` to the Docker Hub namespace configured in the GitHub secrets. Make both Docker Hub repositories public for anonymous pulls. Each image is published for Linux AMD64 and ARM64 with `latest` and full commit SHA tags. The worker runs from the backend image.

Copy [docker-compose.prod.yml](./docker-compose.prod.yml) as `compose.yaml` and copy [.env.example](./.env.example) to the same directory on the server. Copy the example to `.env` and fill in the Docker Hub namespace, bind address, browser-facing URLs, and credentials. Keep the frontend origin and S3 endpoint on HTTPS for public deployments. A TLS proxy must preserve the S3 request host, path, and query for presigned URLs. For a private HTTP deployment, set `SESSION_COOKIE_SECURE=false`.

```bash
docker compose pull
docker compose up -d
```

Open `FRONTEND_ORIGIN` and check `docker compose ps`. Only the frontend and Silo's S3 API have host ports. Set `APP_VERSION` to a full commit SHA to deploy a specific release. Set the worker's layout URL and bearer key to enable VLM jobs.

For an existing deployment, keep its Compose project name and set the volume overrides to its current Docker volume names before switching manifests. Keep the existing bucket and credentials. For buckets with an existing Silo CORS policy, include the configured frontend origin and allow browser uploads via `PUT`. [Silo CORS documentation](https://silo.pigsty.io/reference/minio-mc/mc-cors/)

## SriPage Document AI

[docker-compose.full.yml](./docker-compose.full.yml) deploys the frontend, backend, worker, PostgreSQL, Redis, Silo, PaddleOCR PP-DocLayoutV2, Surya OCR-2, and Agentic OCR with Qwen2.5-VL-7B INT4 on one host using the published Docker Hub images. Surya and Agentic require a Linux AMD64 host with an NVIDIA GPU, a CUDA 12.8-compatible driver, and NVIDIA Container Toolkit.

Copy [.env.full.example](./.env.full.example) to `.env.full` and fill in the Docker Hub namespace, passwords, storage secret, and model API keys. The example uses loopback HTTP for access from the Docker host. For remote access, configure the published ports and browser-facing URLs for your deployment.

```bash
cp .env.full.example .env.full
# Fill in .env.full before starting the stack.
docker compose --env-file .env.full -f docker-compose.full.yml up -d
docker compose --env-file .env.full -f docker-compose.full.yml ps
```

To build the full stack from this checkout, use [docker-compose.full.build.yml](./docker-compose.full.build.yml) with the same `.env.full`. You can skip the Docker Hub namespace and image tags. Compose builds the frontend, backend, worker, PaddleOCR, Surya, and Agentic locally and uses published images for PostgreSQL, Redis, and Silo. Both Compose files share the same project and volumes by default.

```bash
docker compose --env-file .env.full -f docker-compose.full.build.yml up -d --build
docker compose --env-file .env.full -f docker-compose.full.build.yml ps
```

Open the configured `FRONTEND_ORIGIN`. The worker and Agentic start once PaddleOCR and Surya are healthy. The worker can process other methods while Agentic loads Qwen. Surya downloads the base model and adapter from Hugging Face on first startup and caches them in a named volume. Only the frontend and Silo S3 API publish host ports.

## Agentic OCR

Select **Agentic** for Qwen-guided region classification, boundary correction and Surya recognition feedback. The full stack starts Agentic by default. Add a separate `AGENTIC_API_KEY` to existing `.env.full` files before upgrading. See the [Agentic setup and verification guide](./services/ocr-models/agentic/README.md) for separate deployments, resource controls and the result format.
