import os
import unicodedata

from PIL import Image

MODEL_NAME = os.environ.get("MODEL_NAME") or "datalab-to/surya-ocr-2"
ADAPTER_REPO = (
    os.environ.get("OCR_ADAPTER_REPO")
    or "Methmii/sripage-surya-ocr2-handwritten"
)
MAX_IMAGE_SIDE = 768
MAX_SEQ_LENGTH = 2048
MAX_NEW_TOKENS = 256
OCR_PROMPT = (
    "You are a helpful assistant that transcribes Sinhala text from images. "
    "Transcribe all Sinhala text visible in this image exactly. Preserve the original language and wording. "
    "Do not guess, autocorrect, complete, or replace text based on context. Return only the transcription."
)


def resize_image(image: Image.Image) -> Image.Image:
    image = image.convert("RGB")
    if max(image.size) <= MAX_IMAGE_SIDE:
        return image
    scale = MAX_IMAGE_SIDE / max(image.size)
    size = (
        max(1, round(image.width * scale)),
        max(1, round(image.height * scale)),
    )
    return image.resize(size, Image.Resampling.LANCZOS)


def load_transcriber():
    # Unsloth patches Transformers and PEFT, so import it first.
    from unsloth import FastVisionModel

    import torch
    from peft import PeftConfig, PeftModel

    if not torch.cuda.is_available():
        raise RuntimeError("CUDA is required for the Surya OCR service")

    adapter_config = PeftConfig.from_pretrained(ADAPTER_REPO)
    if adapter_config.base_model_name_or_path != MODEL_NAME:
        raise RuntimeError(
            f"Adapter base model {adapter_config.base_model_name_or_path!r} "
            f"does not match configured model {MODEL_NAME!r}"
        )

    dtype = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
    base, tokenizer = FastVisionModel.from_pretrained(
        model_name=MODEL_NAME,
        load_in_4bit=True,
        dtype=dtype,
        max_seq_length=MAX_SEQ_LENGTH,
    )
    model = PeftModel.from_pretrained(base, ADAPTER_REPO, is_trainable=False)
    model.set_adapter("default")
    FastVisionModel.for_inference(model)
    model.eval()

    messages = [{"role": "user", "content": [
        {"type": "image"},
        {"type": "text", "text": OCR_PROMPT},
    ]}]
    prompt = tokenizer.apply_chat_template(messages, add_generation_prompt=True)

    def transcribe(crop: Image.Image) -> str:
        image = resize_image(crop)
        inputs = tokenizer(
            image, prompt, add_special_tokens=False, return_tensors="pt",
        ).to("cuda")
        with torch.inference_mode():
            output = model.generate(
                **inputs,
                max_new_tokens=MAX_NEW_TOKENS,
                do_sample=False,
                use_cache=True,
            )
        tokens = output[:, inputs["input_ids"].shape[-1]:]
        text = tokenizer.batch_decode(
            tokens,
            skip_special_tokens=True,
            clean_up_tokenization_spaces=False,
        )[0]
        return unicodedata.normalize("NFC", text).strip()

    return transcribe
