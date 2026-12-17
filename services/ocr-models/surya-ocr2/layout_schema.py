from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, PositiveInt

Coordinate = Annotated[int, Field(ge=0, le=1000)]


class LayoutModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class CoordinateSystem(LayoutModel):
    type: Literal["normalized"] = "normalized"
    range: tuple[Literal[0], Literal[1000]] = (0, 1000)
    origin: Literal["top-left"] = "top-left"
    bboxFormat: Literal["[x1, y1, x2, y2]"] = "[x1, y1, x2, y2]"


class SourceRender(LayoutModel):
    page1Pixels: tuple[PositiveInt, PositiveInt]
    page1PixelsAt300Dpi: tuple[PositiveInt, PositiveInt] | None = None


class LayoutMetadata(LayoutModel):
    schemaVersion: Literal["1.1"] = "1.1"
    id: str
    name: str
    source: str
    pages: PositiveInt
    coordinateSystem: CoordinateSystem = Field(default_factory=CoordinateSystem)
    sourceRender: SourceRender
    importantNote: str = ""


class Annotation(LayoutModel):
    id: str
    page: PositiveInt
    readingOrder: PositiveInt
    label: str
    text: str
    bbox: tuple[Coordinate, Coordinate, Coordinate, Coordinate]
    questionId: str | None = None
    language: str | None = None
    fieldKey: str | None = None
    placeholder: bool | None = None
    groupId: str | None = None
    parentId: str | None = None
    rowIndex: int | None = None
    columnKey: str | None = None
    choices: list[str] | None = None
    notes: str | None = None
    ocrConfidence: Annotated[float, Field(ge=0, le=1)] | None = None
    reviewRequired: bool | None = None


class LayoutResult(LayoutModel):
    metadata: LayoutMetadata
    annotations: list[Annotation]
