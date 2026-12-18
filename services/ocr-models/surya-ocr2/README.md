# SriPage Surya OCR-2

This FastAPI service uses the `datalab-to/surya-ocr-2` base model and the `Methmii/sripage-surya-ocr2-handwritten` PEFT adapter from Hugging Face. It loads both at startup, uses 4-bit CUDA inference, and keeps Hugging Face downloads in a persistent Docker volume.

## Deploy on a separate EC2 instance

The Docker Hub workflow publishes the CUDA image `sripage-surya-ocr2` for Linux AMD64 with `latest` and full commit SHA tags. Use an x86-64 EC2 instance with an NVIDIA GPU, a CUDA 12.8-compatible NVIDIA driver, and NVIDIA Container Toolkit configured for Docker. [AWS NVIDIA driver guide](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/install-nvidia-driver.html)

1. Copy [compose.prod.yml](./compose.prod.yml) as `compose.yaml` and [.env.prod.example](./.env.prod.example) as `.env`. Set the Docker Hub namespace, a random `OCR_API_KEY`, and the model instance's private IPv4 address in `OCR_BIND_ADDRESS`. Make the Docker Hub repository public for anonymous pulls.
2. If both instances share a VPC, allow inbound TCP `8002` on the model instance's security group from the application instance's security group. Use the configured host port if you change `OCR_PORT`. [AWS security group rules](https://docs.aws.amazon.com/vpc/latest/userguide/security-group-rules.html)
3. Run:

   ```sh
   docker compose pull
   docker compose up -d
   docker compose ps
   ```

The first startup downloads the base model and adapter from Hugging Face into a persistent volume. Wait for the model container to become healthy. Set `HF_TOKEN` if the model repositories require authentication.

On the application EC2 instance, set `VLM_OCR_MODEL=surya-ocr2` and `VLM_OCR_URL=http://MODEL_PRIVATE_IP:8002/v1/ocr` using the model instance's private address and configured host port. Set `VLM_OCR_PRIVATE_KEY` to the same value as `OCR_API_KEY`, then run `docker compose up -d worker`. Keep the layout parser configured. Use an HTTPS endpoint if requests travel outside the private network. New VLM jobs show the OCR model and region transcriptions in the task page's Layout and OCR panel.

## Build locally

- Linux host with an NVIDIA GPU and NVIDIA Container Toolkit configured for Docker.
- Network access to Hugging Face on first startup. Both repositories are currently public; set `HF_TOKEN` in `.env` if authentication is needed.
- Docker Compose v2.

From the repository root:

```sh
cp services/ocr-models/surya-ocr2/.env.example services/ocr-models/surya-ocr2/.env
```

Set a private `OCR_API_KEY` in the copied file. Then build and start the service:

```sh
docker compose \
  --env-file services/ocr-models/surya-ocr2/.env \
  -f services/ocr-models/surya-ocr2/compose.yml \
  up --build -d
```

The first startup downloads the base model and adapter into the `model-cache` volume mounted at `/home/ocr/.cache/huggingface`. The service becomes healthy after model loading completes. It binds to `127.0.0.1:8002` by default; change `OCR_BIND_ADDRESS` or `OCR_PORT` in `.env` to override this.

For a native worker, set the same `VLM_OCR_*` variables in `backend/.env` and use `VLM_OCR_URL=http://127.0.0.1:8002/v1/ocr` when both services run on the same host.

## API

`POST /v1/ocr` accepts one PNG/JPEG page image and one schema 1.1 layout JSON field as multipart form data. The layout must describe one page; all annotation boxes are cropped and transcribed. Bounding boxes use the schema's normalized 0–1000 coordinates. The response is the same layout JSON with OCR text written into each annotation's `text` field.

```sh
curl --fail-with-body http://127.0.0.1:8002/v1/ocr \
  -H "Authorization: Bearer $OCR_API_KEY" \
  -F 'document=@page.png;type=image/png' \
  --form-string "layout=$(cat layout.json)"
```

`GET /health` reports the configured base model, adapter repository, and GPU runtime.
