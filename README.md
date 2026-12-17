# SriPage

SriPage is a local-first PDF parsing demo. The browser uploads PDFs directly to Silo, the API records a job in PostgreSQL and queues it in Redis/BullMQ, and a separate worker runs the selected parser.

See [DEVELOPMENT.md](./DEVELOPMENT.md) for the complete developer runbook, API-only workflow, Silo and Redis inspection commands, database queries, troubleshooting, and parser extension guide.

Run [PaddleOCR PP-DocLayoutV2](./services/layout-parsers/paddleocr/README.md) for layout detection and [Surya OCR-2](./services/ocr-models/surya-ocr2/README.md) for Sinhala handwriting transcription.

For VLM jobs, set `VLM_LAYOUT_PARSER_MODEL=PP-DocLayoutV2`, `VLM_LAYOUT_PARSER_URL` to the service's full `/v1/layout` URL, and `VLM_LAYOUT_PARSER_PRIVATE_KEY` to its bearer key. Use `backend/.env` for a local worker or the root Compose environment for the containerized worker. Use a URL reachable from the worker. A native worker needs Poppler’s `pdfinfo` and `pdftoppm` on its PATH. The native API also needs `pdftoppm` for VLM page previews. The backend image includes both tools.

Set `VLM_OCR_URL` to Surya's full `/v1/ocr` URL and `VLM_OCR_PRIVATE_KEY` to its `OCR_API_KEY` in the same worker environment. For a native worker reaching Surya locally, use `http://127.0.0.1:8002/v1/ocr`. For a containerized worker, use an address reachable from inside the container.

The worker renders PDFs in page order and sends JPEG and PNG uploads directly as single pages. It sends each nonempty layout and its page image to OCR and saves the transcribed annotations under `fields.layout` in the result JSON. Leave both OCR settings empty to run layout detection alone.

## Development

1. Start the dependencies with `docker compose -f docker-compose.dev.yml up -d`.
2. Copy `backend/.env.example` to `backend/.env` and `frontend/.env.example` to `frontend/.env.local`.
3. In `backend`, run `pnpm start:dev`.
4. In another terminal, run `pnpm build && pnpm start:worker` with `WORKER_ENABLED=true` in the environment.
5. In `frontend`, run `pnpm dev`.

## Production

The VLM deployment uses one Compose file for the frontend, API, worker, PostgreSQL, Redis, Silo, PaddleOCR PP-DocLayoutV2, and Surya OCR-2. Run it on a Linux x86-64 host with an NVIDIA GPU and NVIDIA Container Toolkit. PaddleOCR runs on CPU and Surya runs on GPU.

From the repository root, copy [deploy/.env.example](./deploy/.env.example) to `.env` for a new deployment. Fill in `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `STORAGE_SECRET_KEY`, `VLM_LAYOUT_PARSER_PRIVATE_KEY`, and `VLM_OCR_PRIVATE_KEY`. Run `openssl rand -hex 32` separately for each secret. When updating an existing deployment, keep its database and storage credentials and add any missing settings.

Use a published application image tag for `APP_VERSION`. Set `CORS_ORIGIN` and `STORAGE_PUBLIC_ENDPOINT` to the browser-facing URLs. The default host ports are 3101 for the frontend, 3100 for the loopback API, and 9100 for the loopback Silo API. Set the GitHub Actions repository variable `NEXT_PUBLIC_API_URL` to the browser-facing API URL before building the frontend image. Set `HF_TOKEN` if Hugging Face authentication is needed.

```bash
docker compose --env-file .env -f deploy/compose.prod.yml up -d --build
docker compose --env-file .env -f deploy/compose.prod.yml ps
```

The worker starts after both model services pass their health checks and uses their internal Docker addresses. The first build downloads the PaddleOCR layout model. Surya downloads its base model and adapter on first startup and reuses the `surya_model_cache` volume on subsequent starts.

If Compose warns that part of a secret is an unset variable, single-quote the existing value in `.env` so Compose preserves literal dollar signs. Validate with `docker compose --env-file .env -f deploy/compose.prod.yml config --quiet`.

For private GHCR images, run `docker login ghcr.io -u YOUR_GITHUB_USERNAME` and enter a classic GitHub personal access token with `read:packages` when prompted for a password. The account needs read access to both packages. If you run Compose with `sudo`, run the login with `sudo` too. If the pull still fails, verify package access and that `APP_VERSION` was published for both images.

### Source-build application stack

The source-build stack accepts externally hosted model endpoints. Copy the root `.env.example` to `.env` and set the secrets and public Silo endpoint.

```bash
docker compose --env-file .env -f docker-compose.prod.yml up --build
```

The frontend dashboard is available on port 3001, the API on port 3000, the interactive API documentation is available at http://localhost:3000/docs, and the BullMQ queue dashboard is available at http://localhost:3000/admin/queues. The raw OpenAPI document is available at http://localhost:3000/docs-json. Set `SWAGGER_PATH` to change the documentation path. Add a parser by implementing `PdfParser` in `backend/src/parsers` and registering it in `ParserService`.

### Migrating an existing MinIO deployment

Keep the same Compose project name so Silo mounts the existing storage volume. Stop the old stack with the previous Compose configuration and back up the object volume before starting Silo. Keep the existing bucket name and credentials. Rename `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY`, and `MINIO_BUCKET` to their `STORAGE_*` equivalents, and combine the old public host, port, and TLS settings into the full `STORAGE_PUBLIC_ENDPOINT` URL. For an API or worker running outside Compose, set `STORAGE_ENDPOINT` to its full internal URL too. The production manifests use `SILO_HOST_PORT` for the host-side S3 API port, and the deployment manifest uses `SILO_IMAGE` and `SILO_CONSOLE_HOST_PORT`.

After startup, check that an existing artifact downloads and a new upload completes. See the [Silo migration guide](https://silo.pigsty.io/compatibility/migration/).
