import os
from layout_schema import LayoutResult


class RegionRecognition:
    """Strategies receive the original page and selected layout regions only."""

    def __init__(self, client, data, mime, params):
        self.client, self.data, self.mime, self.params = client, data, mime, params

    def request(self, service, **kwargs):
        response = self.client.post(
            os.environ[f"AGENTIC_{service}_URL"],
            headers={"Authorization": "Bearer " + os.environ[f"AGENTIC_{service}_KEY"],
                     **kwargs.pop("headers", {})},
            **kwargs,
        )
        response.raise_for_status()
        layout = LayoutResult.model_validate_json(response.content)
        if layout.metadata.pages != 1 or any(r.page != 1 for r in layout.annotations):
            raise ValueError("Expected one page")
        return layout

    def parse_layout(self):
        return self.request("LAYOUT", params=self.params, content=self.data,
                            headers={"Content-Type": self.mime})

    def recognize_text(self, metadata, regions):
        if not regions:
            return
        layout = LayoutResult(metadata=metadata, annotations=regions)
        result = self.request(
            "OCR", files={"document": ("page", self.data, self.mime)},
            data={"layout": layout.model_dump_json(exclude_none=True)},
        )
        for src, dst in zip(result.annotations, regions, strict=True):
            if src.id != dst.id or src.bbox != dst.bbox:
                raise ValueError("Surya returned mismatched regions")
            dst.text, dst.ocrConfidence = src.text, src.ocrConfidence
