FROM python:3.11-slim-bookworm AS base
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 LAYOUT_MODEL_DIR=/opt/models/DotsOCR
WORKDIR /app
RUN useradd --create-home --uid 10001 layout
COPY download-model.sh ./
RUN pip install --no-cache-dir huggingface-hub==0.34.4 \
    && sh download-model.sh "$LAYOUT_MODEL_DIR"
COPY requirements.txt ./
ENV HF_HUB_OFFLINE=1
EXPOSE 8000
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]

FROM base AS gpu
RUN pip install --no-cache-dir torch==2.7.1 torchvision==0.22.1 --index-url https://download.pytorch.org/whl/cu126 \
    && pip install --no-cache-dir -r requirements.txt
COPY app.py layout_schema.py ./
USER layout

FROM base AS cpu
RUN pip install --no-cache-dir torch==2.7.1 torchvision==0.22.1 --index-url https://download.pytorch.org/whl/cpu \
    && pip install --no-cache-dir -r requirements.txt
COPY app.py layout_schema.py ./
USER layout
