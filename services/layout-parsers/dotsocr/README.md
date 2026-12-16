# DotsOCR layout parser

This standalone FastAPI service runs [dots.ocr](https://huggingface.co/dots-studio/dots.ocr) in the same container as the API. Build from this directory. The image includes the pinned model code and weights downloaded during the build. Allow several GB for the download and substantially more RAM for CPU inference, which uses float32 by default. For a smaller CPU memory footprint, set `LAYOUT_CPU_DTYPE=bfloat16` in `.env`. This reduces weight memory from about 11.3 GiB to 5.7 GiB. Leave extra memory for inference.

## Start one instance

Copy `.env.example` to `.env` and set `LAYOUT_API_KEY` to a strong secret. The default address is `127.0.0.1:8003`. For CPU inference run

```sh
docker compose up --build -d --wait
```

For an NVIDIA host with the NVIDIA Container Toolkit run

```sh
docker compose -f compose.gpu.yml up --build
```

The GPU configuration reserves one GPU. The application falls back to CPU if the CUDA probe fails. Check the selected runtime with `curl -f http://127.0.0.1:8003/health`.

## Try the included sample

After the container is healthy, run the following from this directory. The script uses the running container’s key and published port to submit `sample.png`.

```sh
./run-sample.sh | python3 -m json.tool
```

Stop the CPU service with `docker compose down`.

## Parse a page

Export the same `LAYOUT_API_KEY` in the calling shell. Use HTTPS for remote requests.

```sh
curl --fail-with-body --silent --show-error \
  -H "Authorization: Bearer ${LAYOUT_API_KEY}" \
  -H 'Content-Type: image/png' \
  --data-binary @page.png \
  'http://127.0.0.1:8003/v1/layout?document_id=sample&name=Sample&source=page.png' \
  -o layout-output.json
```

Send one PNG or JPEG (use `image/jpeg`) up to 20 MiB and 24 megapixels. Each side must be at least 28 pixels with an aspect ratio at most 200:1. Use `render_dpi=300` for a page rendered at 300 DPI.

The service limits the longest side to 1120 pixels before model preprocessing to control memory use. It normalizes boxes against the model grid and reports the original upload dimensions in `metadata.sourceRender`. Schema 1.1 annotations preserve model order and use top-left coordinates from 0 to 1000. As in PaddleOCR, each region has label `Handwritten text` and empty text for later transcription.

## Test the API

With Python 3.11, install `requirements.txt` and `httpx==0.28.1`, then run `python -m unittest test_app`. Tests substitute model responses and require no weights.
