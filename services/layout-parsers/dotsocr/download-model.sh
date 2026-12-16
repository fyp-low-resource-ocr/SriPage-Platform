#!/bin/sh
set -eu
python - "$1" <<'PY'
import sys
from huggingface_hub import snapshot_download

snapshot_download(
    repo_id="dots-studio/dots.ocr",
    revision="c0111ce6bc07803dbc267932ffef0ae3a51dc951",
    local_dir=sys.argv[1],
    allow_patterns=["*.safetensors", "*.json", "*.py", "*.txt", "*.jinja"],
)
PY
