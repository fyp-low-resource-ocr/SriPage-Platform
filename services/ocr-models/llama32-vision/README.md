# Sinhala handwriting OCR

This FastAPI service transcribes one detected region at a time using the notebook's 4-bit Llama 3.2 Vision base model and Sinhala handwriting adapter. At startup it loads the base model from Hugging Face or its cache and the adapter from a read-only local mount.

On a Linux host with an NVIDIA GPU and NVIDIA Container Toolkit, copy the example file from the repository root.

```sh
cp services/ocr-models/llama32-vision/.env.example services/ocr-models/llama32-vision/.env
```

Set `OCR_API_KEY` in the copied file. Place the notebook's adapter directory at `services/ocr-models/llama32-vision/artifacts/final_adapter`, or set `OCR_ADAPTER_DIR` to its location. The directory must contain `adapter_config.json` and `adapter_model.safetensors`, both readable by the container.

If the adapter is still in MLflow, download it once from a machine that can reach the tracking server. Set `MLFLOW_TRACKING_URI` to that server's URL before running the command.

```sh
mlflow artifacts download \
  --artifact-uri 'mlflow-artifacts:/3/9c8d225016824ea2ab389863db5da31d/artifacts/model/final_adapter' \
  --dst-path services/ocr-models/llama32-vision/artifacts
```

Start the service once the adapter is in place. The container only needs the mounted files and access to Hugging Face if the base model is absent from its cache.

```sh
docker compose --env-file services/ocr-models/llama32-vision/.env -f services/ocr-models/llama32-vision/compose.yml up --build -d
curl --fail http://127.0.0.1:8001/health
```

Set `HF_TOKEN` if Hugging Face requires authentication. The service becomes healthy after model startup. Compose binds to localhost by default. Set `OCR_BIND_ADDRESS` and `OCR_PORT` for the intended network.

## API

`POST /v1/ocr` accepts a bearer token and two multipart fields.

- `document` is a PDF, PNG, or JPEG of up to 50 MiB.
- `layout` is the [schema 1.1 layout JSON](../../layout-parsers/paddleocr/layout_schema.py) with one-based page numbers. Send the detector output with empty `text` fields. Boxes use top-left-origin coordinates normalized to 0–1000.

```sh
curl --fail-with-body http://127.0.0.1:8001/v1/ocr \
  -H "Authorization: Bearer $OCR_API_KEY" \
  -F 'document=@document.pdf;type=application/pdf' \
  --form-string "layout=$(cat layout.json)"
```

The response is a `LayoutResult` with the same metadata and annotations and the region text filled in. PDF boxes refer to pages as rendered by Poppler, with the long side scaled to 2400 pixels. To OCR boxes detected from an existing raster, submit that raster as the document. Each image request uses a single-page layout.

## Backend integration

Set `VLM_OCR_URL` to the full `/v1/ocr` URL reachable from the backend and set `VLM_OCR_PRIVATE_KEY` to the OCR service's `OCR_API_KEY`. With both variables set, the VLM parser sends each detected page and its layout to OCR before aggregating the results. If both variables are unset, the parser returns the layout stage output.
