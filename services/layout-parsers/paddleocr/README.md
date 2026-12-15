# PaddleOCR layout parser

This standalone FastAPI service runs PP-DocLayoutV2 on one PNG or JPEG page image per request. The image builds include the model weights. Inference returns schema 1.1 JSON with `metadata` and `annotations`. Each detected region is labeled `Handwritten text` with empty `text`. Boxes use top-left coordinates normalized to integer values from 0 through 1000. Overlapping detections are preserved in the model's reading order.

## Start the service

From this directory, copy `.env.example` to `.env` and set `LAYOUT_API_KEY` to a secret of your choice.

```sh
docker compose up --build
```

On an NVIDIA host with a compatible driver and the NVIDIA Container Toolkit, build and run the CUDA variant.

```sh
docker compose -f gpu.yml up --build
```

The CUDA variant selects the first visible GPU if its device probe succeeds and uses CPU if the probe fails. A Compose GPU reservation requires a GPU on the Docker host. Check the selected runtime at `GET /health`. The service listens on port `8000` inside its container. Use HTTPS for remote requests carrying the API key.

## Capture a response

Export `LAYOUT_API_KEY` in the calling shell and use the same key configured on the service. Run this with a representative rendered PDF page. For a JPEG, change the content type to `image/jpeg`.

```sh
curl --fail-with-body --silent --show-error \
  -H "Authorization: Bearer ${LAYOUT_API_KEY}" \
  -H 'Content-Type: image/png' \
  --data-binary @page.png \
  'http://127.0.0.1:8000/v1/layout?document_id=sample-form&name=Sample%20Application%20Form&source=sample.pdf' \
  -o layout-output.json
```

The service reports the uploaded raster dimensions in `sourceRender.page1Pixels`. Include `render_dpi=300` when the image was rendered at 300 DPI to also populate `page1PixelsAt300Dpi`. The service accepts images up to 20 MiB and 24 megapixels. For the later backend integration, use model name `PP-DocLayoutV2`, the full URL ending in `/v1/layout`, and the same inference key as the service.
