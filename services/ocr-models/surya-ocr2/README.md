# SriPage Surya OCR-2

This FastAPI service uses the `datalab-to/surya-ocr-2` base model and the `Methmii/sripage-surya-ocr2-handwritten` PEFT adapter from Hugging Face. It loads both at startup, uses 4-bit CUDA inference, and keeps Hugging Face downloads in a persistent Docker volume.

## Requirements and startup

- Linux host with an NVIDIA GPU and NVIDIA Container Toolkit configured for Docker.
- Network access to Hugging Face on first startup. Both repositories are currently public; set `HF_TOKEN` in `.env` if authentication is needed.
- Docker Compose v2.

Copy the `surya-ocr2` directory to the target host and run these commands from inside it. The directory contains all application code and Docker build files, including its own copy of the schema 1.1 validator.

```sh
cp .env.example .env
```

Set a private `OCR_API_KEY` in the copied file. Then build and start the service:

```sh
docker compose up --build -d
```

The first startup downloads the base model and adapter into the `model-cache` volume mounted at `/home/ocr/.cache/huggingface`. The service becomes healthy after model loading completes. It binds to `127.0.0.1:8002` by default; change `OCR_BIND_ADDRESS` or `OCR_PORT` in `.env` to override this.

## API

`POST /v1/ocr` accepts one PNG/JPEG page image and one schema 1.1 layout JSON field as multipart form data. The layout must describe one page; all annotation boxes are cropped and transcribed. Bounding boxes use the schema's normalized 0–1000 coordinates. The response is the same layout JSON with OCR text written into each annotation's `text` field.

```sh
curl --fail-with-body http://127.0.0.1:8002/v1/ocr \
  -H "Authorization: Bearer $OCR_API_KEY" \
  -F 'document=@sample input/page.png;type=image/png' \
  --form-string "layout=$(cat 'sample input/layout.json')"
```

`GET /health` reports the configured base model, adapter repository, and GPU runtime.
