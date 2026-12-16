FROM python:3.11-slim-bookworm
RUN python -m pip install --no-cache-dir uv==0.10.12
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 \
    USE_TF=0 USE_FLAX=0 TRANSFORMERS_NO_TF=1 \
    PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True \
    HF_HOME=/home/ocr/.cache/huggingface
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates gcc git libc6-dev libgomp1 \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 ocr \
    && install -d -o ocr -g ocr "$HF_HOME"
WORKDIR /app
COPY ocr-models/surya-ocr2/requirements.txt ./
RUN uv pip install --system --no-cache --torch-backend cu128 -r requirements.txt
COPY layout-parsers/paddleocr/layout_schema.py ./
COPY ocr-models/surya-ocr2/app.py ocr-models/surya-ocr2/model.py ./
USER ocr
EXPOSE 8000
CMD ["python", "-m", "uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
