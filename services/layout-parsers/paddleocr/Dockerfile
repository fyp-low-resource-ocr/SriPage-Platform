FROM python:3.11-slim-bookworm AS base
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 \
    LAYOUT_MODEL_DIR=/opt/models/PP-DocLayoutV2
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl libgl1 libglib2.0-0 libgomp1 \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt download-model.sh ./
RUN pip install --no-cache-dir -r requirements.txt \
    && sh download-model.sh "$LAYOUT_MODEL_DIR" \
    && useradd --create-home --uid 10001 layout
COPY app.py layout_schema.py ./
USER layout
EXPOSE 8000
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]

FROM base AS gpu
USER root
RUN pip download --no-deps --no-cache-dir --dest /tmp/paddle-wheel \
        --index-url https://www.paddlepaddle.org.cn/packages/stable/cu126/ paddlepaddle-gpu==3.2.1 \
    && pip install --no-cache-dir /tmp/paddle-wheel/*.whl \
    && rm -rf /tmp/paddle-wheel
USER layout

FROM base AS cpu
USER root
RUN pip install --no-cache-dir paddlepaddle==3.2.1
USER layout
