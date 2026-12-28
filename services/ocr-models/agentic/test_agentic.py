import json
import os
import unittest
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import Mock, patch

import httpx
from fastapi.testclient import TestClient
from PIL import Image

from app import app
from model import Qwen
from contracts import Candidate, Label
from layout_schema import Annotation, LayoutMetadata, LayoutResult, SourceRender
from typing import get_args

BOX = (20, 30, 800, 90)
TEXT = dict(label="Printed text", readable=True, confidence=0.85)
CLASSIFY = {"regions": [dict(id="p1-r001", **TEXT)]}
NONE = {"regions": []}
KEEP = {"decisions": [dict(id="p1-r001", action="keep")]}


class FakeModel:
    def generate(self, prompt, images):
        answer = self.answers.pop(0)
        return answer if isinstance(answer, str) else json.dumps(answer)

    def recognize(self, strategy, metadata, regions):
        strategy.recognize_text(metadata, regions)


class QwenLoadingTest(unittest.TestCase):
    def setUp(self):
        transformers = Mock()
        self.enterContext(patch.dict("sys.modules", torch=Mock(), transformers=transformers))
        self.config = SimpleNamespace(quantization_config={
            "bits": 4, "quant_method": "awq", "modules_to_not_convert": ["visual"],
        })
        transformers.AutoConfig.from_pretrained.return_value = self.config
        self.load = transformers.Qwen2_5_VLForConditionalGeneration.from_pretrained
        self.loading = {"missing_keys": [], "unexpected_keys": []}
        self.load.return_value = Mock(), self.loading

    def test_preserves_dense_output_and_vision_layers(self):
        Qwen()
        kwargs = self.load.call_args.kwargs
        self.assertTrue(kwargs["output_loading_info"])
        self.assertEqual(kwargs["config"].quantization_config["modules_to_not_convert"],
                         ["visual", "lm_head"])

    def test_rejects_output_layer_mismatch_at_startup(self):
        for key, name in (("missing_keys", "lm_head.qweight"),
                          ("unexpected_keys", "lm_head.weight")):
            with self.subTest(key=key), patch.dict(self.loading, {key: [name]}):
                with self.assertRaisesRegex(RuntimeError, "output layer mismatch"):
                    Qwen()


class AgenticTest(unittest.TestCase):
    def setUp(self):
        self.model = FakeModel()
        self.calls = 0
        self.layout = LayoutResult(
            metadata=LayoutMetadata(id="job", pages=1, name="test", source="test",
                                    sourceRender=SourceRender(page1Pixels=(100, 100))),
            annotations=[Annotation(id="p1-r001", label="Handwritten text", page=1,
                                    readingOrder=1, bbox=BOX, text="")],
        )
        self.enterContext(patch.dict(os.environ, AGENTIC_API_KEY="key", AGENTIC_LOG_INVALID_OUTPUT="0",
            AGENTIC_LAYOUT_KEY="layout", AGENTIC_OCR_KEY="ocr",
            AGENTIC_LAYOUT_URL="http://layout/v1/layout", AGENTIC_OCR_URL="http://ocr/v1/ocr"))
        self.enterContext(patch("app.Qwen", return_value=self.model))
        self.client = self.enterContext(TestClient(app))
        app.state.client = self.enterContext(httpx.Client(transport=httpx.MockTransport(self.tool)))

    def tool(self, request):
        self.assertEqual(request.headers["authorization"], "Bearer " + request.url.host)
        result = self.layout
        if request.url.host == "ocr":
            self.calls += 1
            body = request.content.split(b'name="layout"\r\n\r\n')[1].split(b'\r\n')[0]
            result = LayoutResult.model_validate_json(body)
            for r in result.annotations:
                r.text = "සිංහල" if self.calls == 1 else "අලුත්"
        return httpx.Response(200, content=result.model_dump_json())

    def post(self, *answers, key="key"):
        self.model.answers = [dict(structure="Single column"), *answers]
        data = BytesIO()
        Image.new("RGB", (100, 100)).save(data, format="PNG")
        return self.client.post("/v1/agentic?document_id=job&name=test&source=test",
            content=data.getvalue(), headers={"Authorization": "Bearer " + key, "Content-Type": "image/png"})

    def test_contract(self):
        for label in get_args(Label):
            Candidate(label=label, bbox=BOX, readable=True)
        for box in [(10, 0, 1, 9), (-1, 0, 10, 9)]:
            with self.assertRaises(ValueError):
                Candidate(**TEXT, bbox=box)
        self.assertEqual(self.post(key="bad").status_code, 401)
        self.assertEqual(self.post({}, {}).status_code, 502)
        result = self.post(CLASSIFY, NONE, KEEP).json()
        r = LayoutResult.model_validate_json(json.dumps(result["layout"])).annotations[0]
        self.assertEqual((r.label, r.text, r.ocrConfidence), ("Printed text", "සිංහල", None))

    def test_call_order_and_retries(self):
        calls = self.post({}, CLASSIFY, NONE, KEEP).json()["agentic"]["calls"]
        self.assertEqual([c["tool"] for c in calls], [
            "parse_layout", "crop_region", "crop_region", "recognize_text", "crop_region"])
        self.assertEqual(calls[3]["characters"], len("සිංහල"))
        self.assertEqual(calls[3]["inputs"], ["p1-r001"])
        self.assertTrue(all(c["durationMs"] >= 0 for c in calls))

    def test_rollback(self):
        fix = {"decisions": [dict(id="p1-r001", action="modify_boundary",
                                  replacements=[dict(**TEXT, bbox=[10, 30, 850, 100])])]}
        result = self.post(CLASSIFY, NONE, *([fix, dict(accept=False, review=True)] * 3)).json()
        region = result["layout"]["annotations"][0]
        self.assertEqual(region["text"], "සිංහල")
        self.assertTrue(region["reviewRequired"])
        self.assertEqual(self.calls, 4)
        edits = [c for c in result["agentic"]["calls"] if c["tool"] == "modify_boundary"]
        self.assertEqual([c["outcome"] for c in edits], ["rejected"] * 3)
        self.assertEqual(len(result["agentic"]["regions"][region["id"]]["history"]), 3)

    def test_split(self):
        split = {"decisions": [dict(id="p1-r001", action="split_region", replacements=[
            dict(**TEXT, bbox=[20, 30, 400, 90]), dict(**TEXT, bbox=[400, 30, 800, 90])])]}
        result = self.post(CLASSIFY, NONE, split, dict(accept=True, review=False)).json()
        self.assertEqual(len(result["layout"]["annotations"]), 2)
        for t in result["agentic"]["regions"].values():
            self.assertEqual(t["correctionAttempts"], 1)
            self.assertTrue(t["history"][0]["accepted"])

    def test_missing_graphic(self):
        self.layout.annotations.clear()
        result = self.post(dict(regions=[dict(bbox=BOX, label="Logo", readable=False)]),
                           dict(decisions=[dict(id="q1", action="keep")])).json()
        self.assertEqual(self.calls, 0)
        self.assertEqual(result["agentic"]["regions"]["q1"]["origin"], "qwen")

    def test_merge(self):
        self.layout.annotations.append(Annotation(id="b", label="Handwritten text", page=1,
            readingOrder=2, bbox=(20, 100, 800, 150), text=""))
        classes = {"regions": [dict(id=i, **TEXT) for i in ("p1-r001", "b")]}
        merge = dict(id="p1-r001", action="merge_regions", other="b",
                     replacements=[dict(**TEXT, bbox=[20, 30, 800, 150])])
        result = self.post(classes, NONE, dict(decisions=[merge]), dict(accept=True, review=False)).json()
        self.assertEqual(len(result["layout"]["annotations"]), 1)
        history = next(iter(result["agentic"]["regions"].values()))["history"]
        self.assertEqual(len(history[0]["before"]), 2)

    def test_initial_boundary(self):
        classes = dict(regions=[dict(id="p1-r001", suggestedBox=[10, 25, 810, 95], **TEXT)])
        result = self.post(classes, NONE, dict(accept=True, review=False),
                           dict(decisions=[dict(id="q1", action="keep")])).json()
        region = result["layout"]["annotations"][0]
        self.assertEqual(region["text"], "අලුත්")
        self.assertEqual(region["bbox"], [10, 25, 810, 95])

    def test_invalid_feedback_marks_review(self):
        result = self.post(CLASSIFY, NONE, {}, {}).json()
        self.assertTrue(result["layout"]["annotations"][0]["reviewRequired"])

    def test_retries_missing_ids_and_accepts_fenced_json(self):
        response = self.post(NONE, "```json\n" + json.dumps(CLASSIFY) + "\n```", NONE, KEEP)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.calls, 1)

    def test_private_model_output_is_not_logged(self):
        with self.assertLogs("uvicorn.error") as logs:
            response = self.post("private content", "private content")
        self.assertEqual(response.status_code, 502)
        self.assertEqual(response.headers["X-Agentic-Stage"], "qwen")
        self.assertIn("task=Classes", " ".join(logs.output))
        self.assertNotIn("private content", " ".join(logs.output) + response.text)

    def test_log_rejected_outputs_when_enabled(self):
        invalid = "```json\n[]\n```"
        with patch.dict(os.environ, AGENTIC_LOG_INVALID_OUTPUT="1"), self.assertLogs("uvicorn.error") as logs:
            response = self.post(invalid, NONE)
        self.assertEqual(response.status_code, 502)
        self.assertIn(f"output={invalid!r}", logs.output[0])
        self.assertIn(f"output={json.dumps(NONE)!r}", logs.output[1])
        self.assertNotIn("output=", response.text)

    def test_upstream_status_without_private_details(self):
        for stage in ("layout", "ocr"):
            request = httpx.Request("POST", "http://internal/?name=private")
            error = httpx.HTTPStatusError("private", request=request, response=httpx.Response(401))
            method = "parse_layout" if stage == "layout" else "recognize_text"
            with patch("clients.RegionRecognition." + method, side_effect=error), self.assertLogs(
                "uvicorn.error", level="ERROR"
            ) as logs:
                response = self.post(CLASSIFY, NONE)
            self.assertEqual(response.status_code, 502)
            self.assertEqual(response.headers["X-Agentic-Stage"], stage)
            self.assertIn("upstream_status=401", logs.output[0])
            self.assertNotIn("private", logs.output[0] + response.text)

    def test_unavailable_tool(self):
        with patch("clients.RegionRecognition.parse_layout", side_effect=httpx.ReadTimeout("late")):
            self.assertEqual(self.post().status_code, 504)

    def test_unrelated_box(self):
        edit = dict(id="p1-r001", action="modify_boundary",
                    replacements=[dict(**TEXT, bbox=[0, 800, 400, 980])])
        result = self.post(CLASSIFY, NONE, dict(decisions=[edit])).json()
        self.assertEqual(self.calls, 1)
        self.assertTrue(result["layout"]["annotations"][0]["reviewRequired"])

    def test_cannot_erase_text(self):
        edit = dict(id="p1-r001", action="modify_boundary",
                    replacements=[dict(label="Logo", readable=False, bbox=BOX)])
        result = self.post(CLASSIFY, NONE, dict(decisions=[edit]),
                           dict(accept=True, review=False), KEEP).json()
        region = result["layout"]["annotations"][0]
        self.assertEqual(region["text"], "සිංහල")
        self.assertTrue(region["reviewRequired"])
