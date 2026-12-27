FROM python:3.11-slim-bookworm
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 \
    PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True \
    HF_HOME=/home/agent/.cache/huggingface
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates gcc libc6-dev libgomp1 \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 agent && install -d -o agent -g agent "$HF_HOME"
WORKDIR /app
COPY ocr-models/agentic/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY layout-parsers/paddleocr/layout_schema.py ./
COPY ocr-models/agentic/*.py ocr-models/agentic/prompt-v1.txt ./
USER agent
EXPOSE 8000
CMD ["python", "-m", "uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--no-access-log"]
