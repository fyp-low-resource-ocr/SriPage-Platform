from typing import Annotated, Literal
from pydantic import AfterValidator, Field
from layout_schema import Coordinate, LayoutModel, LayoutResult

Label = Literal[
    "Printed text", "Handwritten text", "Table", "Title", "Section-header",
    "Logo", "Page-header", "Page-footer", "List-item", "Footnote", "Signature", "Stamp",
]


def positive(box):
    if box[0] >= box[2] or box[1] >= box[3]:
        raise ValueError("Empty box")
    return box


Box = Annotated[tuple[Coordinate, Coordinate, Coordinate, Coordinate], AfterValidator(positive)]
Confidence = Annotated[float, Field(ge=0, le=1)]


class Overview(LayoutModel):
    structure: str = Field(min_length=1, max_length=400)


class Classification(LayoutModel):
    label: Label
    readable: bool
    confidence: Confidence | None = None


class Candidate(Classification):
    bbox: Box


class Classified(Classification):
    id: str
    suggestedBox: Box | None = None


class Classes(LayoutModel):
    regions: list[Classified]


class Missing(LayoutModel):
    regions: list[Candidate] = Field(max_length=6)


class Decision(LayoutModel):
    id: str
    action: Literal["keep", "review", "modify_boundary", "split_region", "merge_regions"]
    other: str | None = None
    replacements: list[Candidate] = Field(default_factory=list, max_length=4)


class Feedback(LayoutModel):
    decisions: list[Decision]


class Verdict(LayoutModel):
    accept: bool
    review: bool


class Snapshot(LayoutModel):
    id: str
    bbox: Box
    label: Label
    text: str


class Event(LayoutModel):
    operation: Literal["add_region", "modify_boundary", "split_region", "merge_regions"]
    before: list[Snapshot]
    after: list[Snapshot]
    accepted: bool


class Trace(LayoutModel):
    origin: Literal["paddleocr", "qwen"]
    classificationConfidence: Confidence | None = None
    correctionAttempts: int = Field(default=0, ge=0, le=3)
    history: list[Event] = Field(default_factory=list)


class ToolCall(LayoutModel):
    tool: Literal["parse_layout", "crop_region", "recognize_text", "add_region",
                  "modify_boundary", "split_region", "merge_regions"]
    inputs: list[str]
    outputs: list[str]
    durationMs: int = Field(ge=0)
    outcome: Literal["completed", "accepted", "rejected"] = "completed"
    characters: int | None = Field(default=None, ge=0)


class Audit(LayoutModel):
    calls: list[ToolCall] = Field(default_factory=list)
    model: str
    regions: dict[str, Trace]


class Result(LayoutModel):
    layout: LayoutResult
    agentic: Audit
