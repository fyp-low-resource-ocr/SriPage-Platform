import json
import logging
import os
from time import perf_counter_ns
from math import ceil, floor
from typing import get_args

from pydantic import ValidationError

from contracts import (
    Audit, Candidate, Classes, Decision, Event, Feedback, Label, Missing, Overview, Result, Snapshot, ToolCall, Trace,
    Verdict, positive,
)
from layout_schema import Annotation
from model import MODEL

CLASS = '{"label":"Printed text","readable":true,"confidence":0.9}'
CANDIDATE = '{"bbox":[10,20,300,80],' + CLASS[1:]
BATCH = 6
logger = logging.getLogger("uvicorn.error")


def crop_region(page, bbox):
    x, y, right, bottom = bbox
    # Keep surrounding marks visible for boundary review.
    crop = page.crop((
        floor(max(0, x - 12) * page.width / 1000),
        floor(max(0, y - 12) * page.height / 1000),
        ceil(min(1000, right + 12) * page.width / 1000),
        ceil(min(1000, bottom + 12) * page.height / 1000),
    ))
    crop.thumbnail((448, 448))
    return crop


def snapshot(region):
    return Snapshot(id=region.id, bbox=region.bbox, text=region.text, label=region.label)


def intersection(a, b):
    return max(0, min(a[2], b[2]) - max(a[0], b[0])) * max(
        0, min(a[3], b[3]) - max(a[1], b[1]))


def duplicate(a, b):
    def area(box):
        return (box[2] - box[0]) * (box[3] - box[1])

    return intersection(a, b) >= 0.9 * max(area(a), area(b))


def valid_replacement(action, old, specs, regions):
    if action == "split_region":
        if len(specs) < 2 or any(r.parentId == old[0].id for r in regions):
            return False
    elif len(specs) != 1:
        return False
    # Every source must contribute and every proposal must cover source content.
    if any(not any(intersection(r.bbox, s.bbox) for s in specs) for r in old):
        return False
    for i, s in enumerate(specs):
        if not any(intersection(s.bbox, r.bbox) for r in old):
            return False
        if any(duplicate(s.bbox, t.bbox) for t in specs[:i]):
            return False
        if any(duplicate(s.bbox, r.bbox) for r in regions if r not in old):
            return False
    return True


class Controller:
    def __init__(self, model, strategy, page):
        self.model, self.strategy, self.page = model, strategy, page
        self.log_invalid_output = os.getenv("AGENTIC_LOG_INVALID_OUTPUT", "0") == "1"
        self.steps = int(os.getenv("AGENTIC_MAX_STEPS", "64"))
        self.limit = min(3, max(0, int(os.getenv("AGENTIC_MAX_CORRECTIONS", "3"))))
        self.trace = {}
        self.calls = []
        self.readable = {}
        self.serial = 0
        self.initial_edits = []
        self.structure = ""

    def record(self, tool, start, inputs=(), outputs=(), **details):
        call = ToolCall(tool=tool, inputs=[r.id for r in inputs], outputs=[r.id for r in outputs],
                        durationMs=(perf_counter_ns() - start) // 1_000_000, **details)
        self.calls.append(call)
        return call

    def crop(self, region):
        start = perf_counter_ns()
        image = crop_region(self.page, region.bbox)
        self.record("crop_region", start, [region])
        return image

    def invalid_output(self, output):
        if self.log_invalid_output:
            return f" output={output!r}"
        return ""

    def ask(self, schema, instruction, data, focus=()):
        self.stage = "qwen"
        prompt = self.structure + "\n" + instruction + "\nFirst image is the page. Following crops are in input order.\n"
        prompt += json.dumps(data, ensure_ascii=False, separators=(",", ":"))
        for attempt in (1, 2):
            if self.steps <= 0:
                logger.warning("Agentic step budget exhausted task=%s", schema.__name__)
                return None
            self.steps -= 1
            images = [self.page, *(self.crop(r) for r in focus)]
            output = ""
            try:
                output = self.model.generate(prompt, images)
                raw = output.strip()
                if raw.startswith(("```json", "```\n")) and raw.endswith("```"):
                    raw = raw[3:-3].removeprefix("json").strip()
                answer = schema.model_validate_json(raw)
                if schema is Classes and (
                    len(answer.regions) != len(focus)
                    or {c.id for c in answer.regions} != {r.id for r in focus}
                ):
                    logger.warning("Agentic classification ID mismatch attempt=%d expected=%d received=%d%s",
                                   attempt, len(focus), len(answer.regions),
                                   self.invalid_output(output))
                    prompt += "\nReturn every input ID exactly once, unchanged."
                    continue
                return answer
            except ValidationError as exc:
                error = exc.errors(include_input=False, include_context=False)[0]
                logger.warning("Agentic invalid response task=%s attempt=%d type=%s length=%d%s",
                               schema.__name__, attempt, error["type"], len(output),
                               self.invalid_output(output))
                prompt += "\nInvalid response. Follow the JSON format exactly."
            finally:
                for image in images[1:]:
                    image.close()
        return None

    def create(self, candidate):
        self.serial += 1
        while f"q{self.serial}" in self.trace:
            self.serial += 1
        region = Annotation(id=f"q{self.serial}", page=1, readingOrder=1,
                            label=candidate.label, text="", bbox=candidate.bbox,
                            reviewRequired=False)
        self.readable[region.id] = candidate.readable
        return region

    def recognize(self, regions):
        selected = [r for r in regions if self.readable[r.id]]
        if selected:
            start = perf_counter_ns()
            self.stage = "ocr"
            self.model.recognize(self.strategy, self.layout.metadata, selected)
            self.record("recognize_text", start, selected, selected,
                        characters=sum(len(r.text) for r in selected))

    def classify(self, batch):
        answer = self.ask(
            Classes,
            'Classify each box. Return {"regions":[{"id":"input id",' + CLASS[1:] +
            ']}. Use exact labels ' + json.dumps(get_args(Label)) +
            '. readable means it contains relevant text for OCR. Omit confidence if uncertain. '
            'Only for clearly clipped or excessive boxes include "suggestedBox":[x1,y1,x2,y2].',
            [{"id": r.id, "bbox": r.bbox} for r in batch], batch,
        )
        if answer is None:
            raise ValueError("Incomplete Agentic classification")
        items = {c.id: c for c in answer.regions}
        for r in batch:
            c = items[r.id]
            r.label, r.text, r.reviewRequired = c.label, "", False
            r.ocrConfidence = None
            self.readable[r.id] = c.readable
            self.trace[r.id] = Trace(origin="paddleocr", classificationConfidence=c.confidence)
            if c.suggestedBox and c.suggestedBox != r.bbox:
                replacement = Candidate(label=c.label, readable=c.readable,
                                        confidence=c.confidence, bbox=c.suggestedBox)
                self.initial_edits.append((r, Decision(id=r.id, action="modify_boundary",
                                                       replacements=[replacement])))

    def add_missing(self):
        answer = self.ask(
            Missing,
            'Identify clearly visible missed regions only. Return {"regions":[]} if none, '
            'otherwise {"regions":[' + CANDIDATE + ']}. Do not duplicate covered content.',
            [{"id": r.id, "bbox": r.bbox} for r in self.regions],
        )
        if answer is None:
            if not self.regions:
                raise ValueError("Missing page assessment")
            for r in self.regions:
                r.reviewRequired = True
            return
        for c in answer.regions:
            if any(duplicate(r.bbox, c.bbox) for r in self.regions):
                continue
            start = perf_counter_ns()
            r = self.create(c)
            # Insert additions without reordering the existing multi-column layout.
            index = next((i for i, item in enumerate(self.regions)
                          if (item.bbox[1], item.bbox[0]) > (r.bbox[1], r.bbox[0])), len(self.regions))
            self.regions.insert(index, r)
            self.record("add_region", start, outputs=[r], outcome="accepted")
            self.trace[r.id] = Trace(
                origin="qwen", classificationConfidence=c.confidence,
                history=[Event(operation="add_region", before=[], after=[snapshot(r)], accepted=True)],
            )

    def correct(self, current, decision):
        start = perf_counter_ns()
        old = [current]
        specs = decision.replacements
        action = decision.action
        if action == "merge_regions":
            other = next((r for r in self.regions if r.id == decision.other), None)
            if other is None or other is current or other.parentId != current.parentId:
                self.record(action, start, old, outcome="rejected")
                current.reviewRequired = True
                return []
            old.append(other)
        ids = {r.id for r in old}
        attempts = max(self.trace[r.id].correctionAttempts for r in old)
        if attempts >= self.limit or not valid_replacement(action, old, specs, self.regions):
            self.record(action, start, old, outcome="rejected")
            for r in old:
                r.reviewRequired = True
            return []
        proposed = [self.create(c) for c in specs]
        for r in proposed:
            r.parentId = current.parentId
        # Time only the edit. OCR and visual verification run separately.
        edit = self.record(action, start, old, proposed, outcome="rejected")
        self.recognize(proposed)
        event = Event(operation=action, before=list(map(snapshot, old)),
                      after=list(map(snapshot, proposed)), accepted=False)
        verdict = self.ask(
            Verdict,
            'Compare originals and proposed replacements visually and using Surya results. '
            'Accept only evidence-backed improvements preserving all relevant text and marks. '
            'Return {"accept":true,"review":false}. Set review for remaining uncertainty.',
            {"before": [s.model_dump() for s in event.before],
             "after": [s.model_dump() for s in event.after]}, old + proposed,
        )
        lost_text = any(r.text.strip() for r in old) and not any(r.text.strip() for r in proposed)
        event.accepted = bool(verdict and verdict.accept and not lost_text)
        for r in old:
            trace = self.trace[r.id]
            trace.correctionAttempts = attempts + 1
            trace.history.append(event)
        if not event.accepted:
            for r in old:
                r.reviewRequired = True
            return old if attempts + 1 < self.limit and verdict else []

        edit.outcome = "accepted"
        history = []
        for r in old:
            for item in self.trace.pop(r.id).history:
                if item is not event and item not in history:
                    history.append(item)
        for s, r in zip(specs, proposed):
            self.trace[r.id] = Trace(origin="qwen", classificationConfidence=s.confidence,
                                     correctionAttempts=attempts + 1, history=[*history, event])
            r.reviewRequired = verdict.review or (s.readable and not r.text.strip())
        index = min(self.regions.index(r) for r in old)
        self.regions[:] = [r for r in self.regions if r.id not in ids]
        self.regions[index:index] = proposed
        for r in self.regions:
            if r.parentId in ids:
                r.parentId = proposed[0].id
        return [r for r in proposed if r.reviewRequired and attempts + 1 < self.limit]

    def feedback(self):
        pending = list(self.regions)
        while pending:
            batch = [r for r in pending[:BATCH] if r in self.regions]
            del pending[:BATCH]
            if not batch:
                continue
            answer = self.ask(
                Feedback,
                'Inspect OCR, classification and segmentation. Return one decision per ID: '
                '{"decisions":[{"id":"input id","action":"keep"}]}. Actions: keep, review, '
                'modify_boundary, split_region, merge_regions. For edits include replacements '
                '(one for modify or merge, 2-4 for split in reading order) e.g. "replacements":['
                + CANDIDATE + ']. Merge requires "other" ID. Avoid rejected edits.',
                [{**snapshot(r).model_dump(), "text": r.text[:400],
                  "confidence": r.ocrConfidence, "readable": self.readable[r.id],
                  "attempts": self.trace[r.id].correctionAttempts,
                  "rejected": [[s.bbox for s in e.after] for e in self.trace[r.id].history
                               if not e.accepted]} for r in batch], batch,
            )
            decisions = {d.id: d for d in answer.decisions} if answer else {}
            if answer and (len(decisions) != len(answer.decisions) or
                           not decisions.keys() <= {r.id for r in batch}):
                decisions.clear()
            for r in batch:
                if r not in self.regions:
                    continue
                d = decisions.get(r.id)
                if not d or d.action == "review":
                    r.reviewRequired = True
                elif d.action == "keep":
                    if self.readable[r.id] and not r.text.strip():
                        r.reviewRequired = True
                else:
                    pending.extend(self.correct(r, d))

    def run(self):
        overview = self.ask(Overview, 'Inspect the original document. Describe only visual '
                            'structure, columns and document type in at most 40 words. '
                            'Return {"structure":"..."} without any transcription.', {})
        if overview:
            self.structure = "Visual context: " + overview.structure
        start = perf_counter_ns()
        self.stage = "layout"
        self.layout = self.strategy.parse_layout()
        self.record("parse_layout", start, outputs=self.layout.annotations)
        self.regions = self.layout.annotations
        if self.layout.metadata.sourceRender.page1Pixels != self.page.size:
            raise ValueError("Page dimension mismatch")
        ids = {r.id for r in self.regions}
        if len(ids) != len(self.regions):
            raise ValueError("Duplicate region IDs")
        parents = {r.id: r.parentId for r in self.regions}
        for r in self.regions:
            positive(r.bbox)
            ancestors = {r.id}
            parent = r.parentId
            while parent is not None:
                if parent not in parents or parent in ancestors:
                    raise ValueError("Invalid parent")
                ancestors.add(parent)
                parent = parents[parent]
        for i in range(0, len(self.regions), BATCH):
            self.classify(self.regions[i:i+BATCH])
        self.add_missing()
        # Keep a Surya baseline for comparison before committing any initial edits.
        self.recognize(self.regions)
        for region, decision in self.initial_edits:
            self.correct(region, decision)
        self.feedback()
        for order, r in enumerate(self.regions, 1):
            r.readingOrder = order
        self.stage = "result"
        return Result(layout=self.layout, agentic=Audit(model=MODEL, regions=self.trace, calls=self.calls))
