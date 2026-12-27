import { useEffect, useMemo, useRef, useState } from "react";

import { CopyButton, JsonOutput } from "./output-tools";
import { ToolCalls, type ToolCall } from "./tool-calls";
import { Icon } from "../../header";

type Snapshot = { label: string; bbox: number[]; text: string };
export type Agentic = {
  calls?: ToolCall[];
  model: string;
  regions: Record<
    string,
    {
      classificationConfidence?: number;
      correctionAttempts: number;
      origin: string;
      history: {
        operation: string;
        accepted: boolean;
        before: Snapshot[];
        after: Snapshot[];
      }[];
    }
  >;
};

type Region = {
  reviewRequired?: boolean;
  fieldKey?: string | null;
  language?: string | null;
  notes?: string | null;
  ocrConfidence?: number | null;
  id: string;
  page: number;
  readingOrder: number;
  label: string;
  text: string;
  bbox: [number, number, number, number];
};

type Layout = {
  metadata: {
    pages: number;
    sourceRender: {
      pagePixels?: [number, number][];
      page1Pixels?: [number, number];
    };
  };
  annotations: Region[];
};

export function getVlmResult(output: unknown) {
  const { layout, ocrModel, agentic } =
    (
      output as {
        fields?: { layout?: Layout; ocrModel?: unknown; agentic?: Agentic };
      } | null
    )?.fields ?? {};
  if (
    layout?.metadata?.sourceRender &&
    Number.isSafeInteger(layout.metadata.pages) &&
    layout.metadata.pages > 0 &&
    Array.isArray(layout.annotations)
  ) {
    return {
      layout,
      agentic,
      ocrModel: typeof ocrModel === "string" ? ocrModel : undefined,
    };
  }
}

export function ResultViewer({
  output,
  result,
  pagePreviewBase,
  filename,
}: {
  output: unknown;
  result: ReturnType<typeof getVlmResult>;
  pagePreviewBase: string;
  filename: string;
}) {
  const viewer = useRef<HTMLElement>(null);
  const [mode, setMode] = useState("Layout");
  const [fullscreen, setFullscreen] = useState(false);
  const view = result ? mode : "JSON";
  useEffect(() => {
    if (!fullscreen) return;
    function close(event: KeyboardEvent) {
      if (event.key === "Escape") setFullscreen(false);
    }
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [fullscreen]);
  const ordered = useMemo(
    () =>
      result?.layout.annotations
        .slice()
        .sort((a, b) => a.page - b.page || a.readingOrder - b.readingOrder) ??
      [],
    [result?.layout.annotations],
  );
  const transcript = useMemo(
    () =>
      ordered
        .map((r) => r.text.trim())
        .filter(Boolean)
        .join("\n\n"),
    [ordered],
  );
  function download(text = false) {
    const url = URL.createObjectURL(
      new Blob([text ? transcript : JSON.stringify(output, null, 2)], {
        type: text ? "text/plain;charset=utf-8" : "application/json",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = filename + (text ? ".txt" : ".json");
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <section
      className="viewer"
      ref={viewer}
      aria-label="Parsing results"
      data-expanded={fullscreen}
    >
      <div className="viewer-tools">
        <h2>Results</h2>
        {result && (
          <div className="modes">
            {[
              "Layout",
              ...(result.agentic ? ["Tool calls"] : []),
              "Text",
              "JSON",
            ].map((name) => (
              <button
                key={name}
                aria-pressed={view === name}
                onClick={() => setMode(name)}
              >
                <Icon>
                  {name === "Tool calls"
                    ? "trending_up"
                    : name === "Layout"
                      ? "queue"
                      : name === "Text"
                        ? "description"
                        : "data_object"}
                </Icon>{" "}
                {name}
                {name === "Tool calls" && !!result.agentic?.calls?.length && (
                  <small className="call-count">
                    {result.agentic.calls.length}
                  </small>
                )}
              </button>
            ))}
          </div>
        )}
        <button className="download" onClick={() => download()}>
          <Icon>download</Icon> Download JSON
        </button>
        <button
          aria-label={fullscreen ? "Exit full screen" : "Full screen"}
          title={fullscreen ? "Exit full screen" : "Full screen"}
          onClick={() => {
            setFullscreen(!fullscreen);
            viewer.current?.scrollTo(0, 0);
          }}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path
              d={
                fullscreen
                  ? "M3 9h6V3m6 0v6h6m0 6h-6v6m-6 0v-6H3"
                  : "M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"
              }
            />
          </svg>
        </button>
      </div>
      {result && (
        <div hidden={view !== "Layout"}>
          <VlmLayout {...result} pagePreviewBase={pagePreviewBase} />
        </div>
      )}
      {view === "Tool calls" && result?.agentic && (
        <ToolCalls audit={result.agentic} />
      )}
      {view === "JSON" && <JsonOutput output={output} />}
      {view === "Text" && result && (
        <>
          {transcript && (
            <div className="output-tools">
              <span>{transcript.length.toLocaleString()} characters</span>
              <CopyButton value={transcript} label="Copy text" />
              <button onClick={() => download(true)}>Download TXT</button>
            </div>
          )}
          <article className="output" tabIndex={0}>
            {transcript
              ? ordered.map((region, index) => (
                  <div key={region.id}>
                    {ordered[index - 1]?.page !== region.page && (
                      <h3>Page {region.page}</h3>
                    )}
                    {region.text.trim() && (
                      <p
                        className={
                          /heading|title/i.test(region.label)
                            ? "reading-title"
                            : undefined
                        }
                      >
                        {region.text}
                      </p>
                    )}
                  </div>
                ))
              : "No text returned for this document."}
          </article>
        </>
      )}
    </section>
  );
}

function tone(region: Region) {
  if (region.reviewRequired) return "#b93842";
  if (/title|heading/i.test(region.label)) return "#8450bc";
  if (/table|cell/i.test(region.label)) return "#167865";
  if (/figure|image|picture/i.test(region.label)) return "#a35b14";
  return "#3268b7";
}

function RegionCrop({
  image,
  region,
}: {
  image: HTMLImageElement;
  region: Region;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const [x, y, r, b] = region.bbox;
    const w = image.naturalWidth / 1000,
      h = image.naturalHeight / 1000;
    const width = (r - x) * w,
      height = (b - y) * h;
    if (width <= 0 || height <= 0) return;
    const scale = Math.min(1, 1400 / width, 1200 / height);
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    canvas
      .getContext("2d")
      ?.drawImage(
        image,
        x * w,
        y * h,
        width,
        height,
        0,
        0,
        canvas.width,
        canvas.height,
      );
  }, [image, region]);
  return (
    <canvas
      className="crop"
      ref={ref}
      aria-label="Selected area of original page"
    />
  );
}

function VlmLayout({
  layout,
  ocrModel,
  agentic,
  pagePreviewBase,
}: {
  layout: Layout;
  ocrModel?: string;
  agentic?: Agentic;
  pagePreviewBase: string;
}) {
  const [preview, setPreview] = useState<HTMLImageElement>();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [fit, setFit] = useState(false);
  const [zoom, setZoom] = useState(100);
  const [boxes, setBoxes] = useState(true);
  const canvas = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string>();
  const [previewStatus, setPreviewStatus] = useState<
    "loading" | "loaded" | "error"
  >("loading");
  const { pages, sourceRender } = layout.metadata;
  const byPage = useMemo(() => {
    const groups = new Map<number, Region[]>();
    for (const region of layout.annotations) {
      if (!groups.has(region.page)) groups.set(region.page, []);
      groups.get(region.page)!.push(region);
    }
    for (const group of groups.values())
      group.sort((a, b) => a.readingOrder - b.readingOrder);
    return groups;
  }, [layout.annotations]);
  const regions = byPage.get(page) ?? [];
  const term = query.trim().toLowerCase();
  const searching = !!(term || filter);
  const matches = searching
    ? Array.from(byPage.keys())
        .sort((a, b) => a - b)
        .flatMap((key) => byPage.get(key)!)
        .filter(
          (r) =>
            (!filter ||
              (filter === "review"
                ? r.reviewRequired
                : r.label === filter.slice(1))) &&
            (!term ||
              [r.text, r.label, r.fieldKey, r.notes].some((v) =>
                v?.toLowerCase().includes(term),
              )),
        )
    : regions;
  const selected =
    regions.find((region) => region.id === selectedId) ??
    regions.find((region) => region.text.trim()) ??
    regions[0];
  const trace = selected && agentic?.regions[selected.id];
  const dimensions =
    sourceRender.pagePixels?.[page - 1] ??
    (page === 1 ? sourceRender.page1Pixels : undefined);

  function changePage(nextPage: number) {
    if (nextPage === page) return;
    setPreview(undefined);
    setPreviewStatus("loading");
    canvas.current?.scrollTo(0, 0);
    if (!searching) list.current?.scrollTo(0, 0);
    setPage(nextPage);
    setSelectedId(undefined);
  }
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const pane = canvas.current;
    const paper = sheet.current;
    if (!pane || !paper || !selectedId || !selected || !preview) return;
    const [x, y, right, bottom] = selected.bbox;
    pane.scrollTo({
      left:
        paper.offsetLeft +
        (paper.offsetWidth * (x + right)) / 2000 -
        pane.clientWidth / 2,
      top:
        paper.offsetTop +
        (paper.offsetHeight * (y + bottom)) / 2000 -
        pane.clientHeight / 2,
    });
  }, [selectedId, selected, preview, zoom, fit]);
  const rail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const track = rail.current;
    const item = track?.children[page - 1] as HTMLElement | undefined;
    if (track && item)
      track.scrollTo({
        top: item.offsetTop - (track.clientHeight - item.offsetHeight) / 2,
      });
  }, [page]);

  return (
    <section
      data-vision={!agentic}
      className="vlm-layout"
      aria-labelledby="vlm-layout-title"
    >
      <div className="vlm-layout-heading">
        <div>
          <h4 id="vlm-layout-title">
            {ocrModel ? "Layout and OCR" : "Detected layout"}
          </h4>
          {agentic && <p>Agent {agentic.model}</p>}
          {ocrModel && <p>OCR model {ocrModel}</p>}
          <p aria-live="polite">
            Page {page} of {pages} · {regions.length} detected{" "}
            {regions.length === 1 ? "region" : "regions"}
          </p>
        </div>
        <div className="vlm-layout-nav">
          <button aria-pressed={fit} onClick={() => setFit(!fit)}>
            Fit page
          </button>
          <button onClick={() => setBoxes(!boxes)} aria-pressed={boxes}>
            Boxes
          </button>
          <button
            aria-label="Zoom out"
            disabled={zoom <= 50}
            onClick={() => {
              setFit(false);
              setZoom(zoom - 25);
            }}
          >
            −
          </button>
          <button
            title="Reset zoom"
            onClick={() => {
              setFit(false);
              setZoom(100);
            }}
          >
            {fit ? "Fit" : zoom + "%"}
          </button>
          <button
            aria-label="Zoom in"
            disabled={zoom >= 300}
            onClick={() => {
              setFit(false);
              setZoom(zoom + 25);
            }}
          >
            +
          </button>
        </div>
        {pages > 1 && (
          <div className="vlm-layout-nav">
            <button
              type="button"
              disabled={page === 1}
              onClick={() => changePage(page - 1)}
            >
              Previous page
            </button>
            <button
              type="button"
              disabled={page === pages}
              onClick={() => changePage(page + 1)}
            >
              Next page
            </button>
          </div>
        )}
      </div>
      <div className="vlm-layout-body">
        {pages > 1 && (
          <div className="page-rail" aria-label="Page overview" ref={rail}>
            {Array.from({ length: pages }, (_, i) => (
              <button
                key={i}
                aria-current={page === i + 1 ? "page" : undefined}
                aria-label={"Go to page " + (i + 1)}
                onClick={() => changePage(i + 1)}
              >
                <svg viewBox="0 0 1000 1350" aria-hidden="true">
                  {byPage.get(i + 1)?.map((r) => (
                    <rect
                      key={r.id}
                      x={r.bbox[0]}
                      y={r.bbox[1] * 1.35}
                      width={r.bbox[2] - r.bbox[0]}
                      height={(r.bbox[3] - r.bbox[1]) * 1.35}
                      fill={tone(r)}
                      opacity={selected?.id === r.id ? 1 : 0.4}
                    />
                  ))}
                </svg>
                {i + 1}
              </button>
            ))}
          </div>
        )}
        <div ref={canvas} className="vlm-layout-canvas">
          <div
            ref={sheet}
            className="vlm-layout-page"
            role="group"
            aria-label={`Bounding boxes for page ${page}`}
            style={{
              width:
                fit && preview
                  ? "min(100%, " +
                    (preview.naturalWidth / preview.naturalHeight) * 100 +
                    "cqh)"
                  : zoom + "%",
              aspectRatio:
                previewStatus === "loading" && dimensions
                  ? dimensions.join(" / ")
                  : undefined,
            }}
          >
            {/* The browser must send the task owner's session cookie to load the preview. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              key={page}
              src={`${pagePreviewBase}/${page}`}
              alt={`Uploaded document, page ${page}`}
              hidden={previewStatus !== "loaded"}
              onLoad={(e) => {
                setPreview(e.currentTarget);
                setPreviewStatus("loaded");
              }}
              onError={() => setPreviewStatus("error")}
            />
            {previewStatus !== "loaded" && (
              <p className="vlm-preview-status" role="status">
                {previewStatus === "loading"
                  ? "Loading page preview…"
                  : "Page preview unavailable."}
              </p>
            )}
            {previewStatus === "loaded" && !agentic && (
              <div
                key={"scan-" + page}
                className="page-scan"
                aria-hidden="true"
              />
            )}
            {previewStatus === "loaded" &&
              boxes &&
              regions.map((region) => {
                const [left, top, right, bottom] = region.bbox;
                return (
                  <button
                    type="button"
                    key={region.id}
                    className="vlm-region"
                    aria-label={`Region ${region.readingOrder} · ${region.label}`}
                    aria-pressed={selected?.id === region.id}
                    onClick={() => {
                      setSelectedId(region.id);
                      const index = matches.indexOf(region);
                      if (index >= 0)
                        list.current?.children[index]?.scrollIntoView({
                          block: "nearest",
                        });
                    }}
                    style={{
                      animationDelay:
                        Math.min(500, region.readingOrder * 30) + "ms",
                      color: tone(region),
                      left: `${left / 10}%`,
                      top: `${top / 10}%`,
                      width: `${(right - left) / 10}%`,
                      height: `${(bottom - top) / 10}%`,
                    }}
                  >
                    <span
                      style={{
                        background:
                          selected?.id === region.id ? "#bc3613" : tone(region),
                      }}
                      aria-hidden="true"
                    >
                      {region.readingOrder}
                    </span>
                  </button>
                );
              })}
          </div>
        </div>
        <div className="vlm-layout-regions">
          {selected && (
            <div
              key={selected.id}
              className="vlm-region-details"
              tabIndex={0}
              aria-live="polite"
            >
              <div className="region-title">
                <span style={{ background: tone(selected) }}>
                  {selected.readingOrder}
                </span>
                <strong>{selected.label}</strong>
                {selected.text.trim() && <CopyButton value={selected.text} />}
              </div>
              {preview && <RegionCrop image={preview} region={selected} />}
              <p className="ocr-text">
                {selected.text.trim() || "No text returned for this region."}
              </p>
              <div className="region-meta">
                {selected.language && <span>{selected.language}</span>}
                {selected.fieldKey && <span>{selected.fieldKey}</span>}
                {selected.ocrConfidence != null && (
                  <span>
                    OCR confidence {Math.round(selected.ocrConfidence * 100)}%
                  </span>
                )}
                {selected.reviewRequired && <strong>Review required</strong>}
              </div>
              {selected.notes && <p>{selected.notes}</p>}
              <details>
                <summary>Coordinates</summary>
                <p className="coords">
                  Bounds [{selected.bbox.join(", ")}] · 0–1000
                </p>
              </details>
              {trace && (
                <>
                  <p>
                    {selected.reviewRequired ? "Needs human review" : "Checked"}{" "}
                    · {trace.origin === "qwen" ? "Qwen" : "PaddleOCR"} ·{" "}
                    {trace.correctionAttempts} correction attempts
                  </p>
                  {trace.classificationConfidence !== undefined && (
                    <p>
                      Classification confidence (estimate){" "}
                      {Math.round(trace.classificationConfidence * 100)}%
                    </p>
                  )}
                  {trace.history.length > 0 && (
                    <details key={selected.id}>
                      <summary>
                        Modification history ({trace.history.length})
                      </summary>
                      {trace.history.map((event, i) => (
                        <div key={i}>
                          <strong>
                            {event.operation.replaceAll("_", " ")} ·{" "}
                            {event.accepted ? "Accepted" : "Rejected"}
                          </strong>
                          {(["before", "after"] as const).map((stage) =>
                            event[stage].map((item, j) => (
                              <p key={stage + j}>
                                {stage === "before" ? "Before" : "Proposed"} ·{" "}
                                {item.label} [{item.bbox.join(", ")}]{" "}
                                {item.text}
                              </p>
                            )),
                          )}
                        </div>
                      ))}
                    </details>
                  )}
                </>
              )}
            </div>
          )}
          <h5>
            {searching ? "All pages" : "Reading order"} · {matches.length}{" "}
            {matches.length === 1 ? "region" : "regions"}
          </h5>
          <div className="region-search">
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                list.current?.scrollTo(0, 0);
              }}
              placeholder="Search all pages…"
              aria-label="Search all pages"
            />
            <select
              value={filter}
              aria-label="Filter regions"
              onChange={(e) => {
                setFilter(e.target.value);
                list.current?.scrollTo(0, 0);
              }}
            >
              <option value="">All types</option>
              <option value="review">Needs review</option>
              {Array.from(new Set(layout.annotations.map((r) => r.label)))
                .sort()
                .map((label) => (
                  <option key={label} value={"#" + label}>
                    {label}
                  </option>
                ))}
            </select>
          </div>
          {matches.length ? (
            <ol ref={list}>
              {matches.map((region) => (
                <li key={region.id}>
                  <button
                    aria-pressed={selected?.id === region.id}
                    onClick={() => {
                      changePage(region.page);
                      setSelectedId(region.id);
                    }}
                  >
                    <i style={{ background: tone(region) }} />
                    <b>
                      {searching && "P" + region.page + " · "}
                      {region.readingOrder} · {region.label}
                      {region.reviewRequired && <strong> · Review</strong>}
                    </b>
                    <small>
                      {region.text.trim().slice(0, 180) || "No extracted text"}
                    </small>
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <p>
              {searching
                ? "No matching regions."
                : "No regions detected on this page."}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
