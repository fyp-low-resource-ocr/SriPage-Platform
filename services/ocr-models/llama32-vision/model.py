import json
import os
import unicodedata
from pathlib import Path

from PIL import Image

MODEL_NAME = os.environ.get("MODEL_NAME") or "unsloth/Llama-3.2-11B-Vision-Instruct-unsloth-bnb-4bit"
PROMPT = (
    "You are a helpful assistant that transcribes Sinhala text from images. "
    "Transcribe all Sinhala text visible in this image exactly. Preserve the original language and wording. "
    "Do not guess, autocorrect, complete, or replace text based on context. Return only the transcription."
)


def load_transcriber():
    adapter = Path(os.environ.get("OCR_ADAPTER_PATH") or "/opt/ocr/adapter")
    config_path = adapter / "adapter_config.json"
    if not config_path.is_file() or not (adapter / "adapter_model.safetensors").is_file():
        raise RuntimeError(
            f"OCR adapter directory {adapter} must contain "
            "adapter_config.json and adapter_model.safetensors"
        )
    config = json.loads(config_path.read_text(encoding="utf-8"))
    if config.get("base_model_name_or_path") != MODEL_NAME:
        raise RuntimeError("OCR adapter base model does not match the configured model")

    # Unsloth applies patches before Transformers and PEFT are imported.
    from unsloth import FastVisionModel
    import torch
    from peft import PeftModel

    if not torch.cuda.is_available():
        raise RuntimeError("CUDA is required for the Sinhala handwriting model")

    base, tokenizer = FastVisionModel.from_pretrained(
        model_name=MODEL_NAME,
        load_in_4bit=True,
        dtype=torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16,
        max_seq_length=2048,
    )
    model = PeftModel.from_pretrained(base, str(adapter), is_trainable=False)
    FastVisionModel.for_inference(model)
    model.eval()
    prompt = tokenizer.apply_chat_template(
        [{"role": "user", "content": [
            {"type": "image"},
            {"type": "text", "text": PROMPT},
        ]}],
        add_generation_prompt=True,
    )

    def transcribe(crop: Image.Image) -> str:
        crop.thumbnail((768, 768), Image.Resampling.LANCZOS)
        inputs = tokenizer(
            crop, prompt, add_special_tokens=False, return_tensors="pt",
        ).to("cuda")
        with torch.inference_mode():
            output = model.generate(
                **inputs, max_new_tokens=256, do_sample=False, use_cache=True,
            )
        tokens = output[:, inputs["input_ids"].shape[-1]:]
        text = tokenizer.batch_decode(
            tokens, skip_special_tokens=True, clean_up_tokenization_spaces=False,
        )[0]
        return unicodedata.normalize("NFC", text).strip()

    return transcribe
