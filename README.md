# SriPage

SriPage is a local-first PDF parsing demo. The browser uploads PDFs directly to Silo, the API records a job in PostgreSQL and queues it in Redis/BullMQ, and a separate worker runs the selected parser.

See [DEVELOPMENT.md](./DEVELOPMENT.md) for the complete developer runbook, API-only workflow, Silo and Redis inspection commands, database queries, troubleshooting, and parser extension guide.

See the [standalone PaddleOCR layout parser](./services/layout-parsers/paddleocr/README.md) to run PP-DocLayoutV2 and capture its inference output. Each layout parser has its own directory under `services/layout-parsers/`. See the [Sinhala handwriting OCR service](./services/ocr-models/llama32-vision/README.md) to transcribe the detected regions with the Llama 3.2 Vision adapter.

For VLM jobs, set `VLM_LAYOUT_PARSER_MODEL=PP-DocLayoutV2`, `VLM_LAYOUT_PARSER_URL` to the service's full `/v1/layout` URL, and `VLM_LAYOUT_PARSER_PRIVATE_KEY` to its bearer key. Use `backend/.env` for a local worker or the root Compose environment for the containerized worker. Use a URL reachable from the worker. A native worker needs Poppler’s `pdfinfo` and `pdftoppm` on its PATH. The native API also needs `pdftoppm` for VLM page previews. The backend image includes both tools.

The worker renders PDFs in page order and sends JPEG and PNG uploads directly as single pages. It saves annotations under `fields.layout` in the result JSON. OCR is a later step, so PaddleOCR layout annotations have empty text.

## Development

1. Start the dependencies with `docker compose -f docker-compose.dev.yml up -d`.
2. Copy `backend/.env.example` to `backend/.env` and `frontend/.env.example` to `frontend/.env.local`.
3. In `backend`, run `pnpm start:dev`.
4. In another terminal, run `pnpm build && pnpm start:worker` with `WORKER_ENABLED=true` in the environment.
5. In `frontend`, run `pnpm dev`.

## Production

Copy the root `.env.example` to `.env`, set the secrets and public Silo endpoint, then run:

```bash
docker compose --env-file .env -f docker-compose.prod.yml up --build
```

The frontend dashboard is available on port 3001, the API on port 3000, the interactive API documentation is available at http://localhost:3000/docs, and the BullMQ queue dashboard is available at http://localhost:3000/admin/queues. The raw OpenAPI document is available at http://localhost:3000/docs-json. Set `SWAGGER_PATH` to change the documentation path. Add a parser by implementing `PdfParser` in `backend/src/parsers` and registering it in `ParserService`.

### Migrating an existing MinIO deployment

Keep the same Compose project name so Silo mounts the existing storage volume. Stop the old stack with the previous Compose configuration and back up the object volume before starting Silo. Keep the existing bucket name and credentials. Rename `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY`, and `MINIO_BUCKET` to their `STORAGE_*` equivalents, and combine the old public host, port, and TLS settings into the full `STORAGE_PUBLIC_ENDPOINT` URL. For an API or worker running outside Compose, set `STORAGE_ENDPOINT` to its full internal URL too. The production manifests use `SILO_HOST_PORT` for the host-side S3 API port, and the deployment manifest uses `SILO_IMAGE` and `SILO_CONSOLE_HOST_PORT`.

After startup, check that an existing artifact downloads and a new upload completes. See the [Silo migration guide](https://silo.pigsty.io/compatibility/migration/).
