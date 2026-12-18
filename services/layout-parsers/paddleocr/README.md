# PaddleOCR layout parser

This standalone FastAPI service runs PP-DocLayoutV2 on one PNG or JPEG page image per request. The image builds include the model weights. Inference returns schema 1.1 JSON with `metadata` and `annotations`. Each detected region is labeled `Handwritten text` with empty `text`. Boxes use top-left coordinates normalized to integer values from 0 through 1000. Overlapping detections are preserved in the model's reading order.

## Deploy on a separate EC2 instance

The Docker Hub workflow publishes the CPU image `sripage-paddleocr` with `latest` and full commit SHA tags. The image includes the PP-DocLayoutV2 weights.

1. Copy [compose.prod.yml](./compose.prod.yml) as `compose.yaml` and [.env.prod.example](./.env.prod.example) as `.env` to the model EC2 instance. Fill in the Docker Hub namespace, a random API key, and the model instance's **private IPv4 address** in `LAYOUT_BIND_ADDRESS`. For anonymous pulls, make the Docker Hub repository public.
2. When the two instances share a VPC, allow inbound TCP `8000` on the model instance's security group from the application instance's security group. Use the configured host port if you change `LAYOUT_PORT`. [AWS security group rules](https://docs.aws.amazon.com/vpc/latest/userguide/security-group-rules.html)
3. Run:

   ```sh
   docker compose pull
   docker compose up -d
   docker compose ps
   ```

In the application EC2 instance's deployment `.env`, set `VLM_LAYOUT_PARSER_MODEL=PP-DocLayoutV2`, `VLM_LAYOUT_PARSER_URL=http://MODEL_PRIVATE_IP:8000/v1/layout`, and `VLM_LAYOUT_PARSER_PRIVATE_KEY` to the model's `LAYOUT_API_KEY`. Replace `MODEL_PRIVATE_IP` with the model instance's private IPv4 address and use the configured port. Apply the change with `docker compose up -d worker`. Use an HTTPS model endpoint if requests travel outside the private network.

## Build locally

From this directory, copy `.env.example` to `.env` and set `LAYOUT_API_KEY` to a secret of your choice.

```sh
docker compose up --build
```

On an NVIDIA host with a compatible driver and the NVIDIA Container Toolkit, build and run the CUDA variant.

```sh
docker compose -f compose.gpu.yml up --build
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
