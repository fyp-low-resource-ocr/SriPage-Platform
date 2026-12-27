import { useEffect, useRef, useState } from "react";

type Snapshot = { label: string; bbox: number[]; text: string };
type Agentic = {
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
  function download() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(output, null, 2)], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = filename + ".json";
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
            {["Layout", "Text", "JSON"].map((name) => (
              <button
                key={name}
                aria-pressed={view === name}
                onClick={() => setMode(name)}
              >
                {name}
              </button>
            ))}
          </div>
        )}
        <button className="download" onClick={download}>
          Download JSON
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
      {view === "JSON" && (
        <pre tabIndex={0} className="output">
          {JSON.stringify(output, null, 2)}
        </pre>
      )}
      {view === "Text" && result && (
        <article className="output" tabIndex={0}>
          {result.layout.annotations.some((r) => r.text.trim())
            ? result.layout.annotations
                .slice()
                .sort(
                  (a, b) => a.page - b.page || a.readingOrder - b.readingOrder,
                )
                .map((region, index, all) => (
                  <div key={region.id}>
                    {all[index - 1]?.page !== region.page && (
                      <h3>Page {region.page}</h3>
                    )}
                    {region.text.trim() && <p>{region.text}</p>}
                  </div>
                ))
            : "No text returned for this document."}
        </article>
      )}
    </section>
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
  const regions = layout.annotations
    .filter((region) => region.page === page)
    .sort((a, b) => a.readingOrder - b.readingOrder);
  const selected =
    regions.find((region) => region.id === selectedId) ??
    regions.find((region) => region.text.trim()) ??
    regions[0];
  const trace = selected && agentic?.regions[selected.id];
  const dimensions =
    sourceRender.pagePixels?.[page - 1] ??
    (page === 1 ? sourceRender.page1Pixels : undefined);

  function changePage(nextPage: number) {
    setPreviewStatus("loading");
    canvas.current?.scrollTo(0, 0);
    list.current?.scrollTo(0, 0);
    setPage(nextPage);
    setSelectedId(undefined);
  }

  return (
    <section className="vlm-layout" aria-labelledby="vlm-layout-title">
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
          <button onClick={() => setBoxes(!boxes)} aria-pressed={boxes}>
            Boxes
          </button>
          <button
            aria-label="Zoom out"
            disabled={zoom <= 50}
            onClick={() => setZoom(zoom - 25)}
          >
            −
          </button>
          <button title="Reset zoom" onClick={() => setZoom(100)}>
            {zoom}%
          </button>
          <button
            aria-label="Zoom in"
            disabled={zoom >= 300}
            onClick={() => setZoom(zoom + 25)}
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
        <div ref={canvas} className="vlm-layout-canvas">
          <div
            className="vlm-layout-page"
            role="group"
            aria-label={`Bounding boxes for page ${page}`}
            style={{
              width: zoom + "%",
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
              onLoad={() => setPreviewStatus("loaded")}
              onError={() => setPreviewStatus("error")}
            />
            {previewStatus !== "loaded" && (
              <p className="vlm-preview-status" role="status">
                {previewStatus === "loading"
                  ? "Loading page preview…"
                  : "Page preview unavailable."}
              </p>
            )}
            {previewStatus === "loaded" &&
              boxes &&
              regions.map((region, index) => {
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
                      list.current?.children[index]?.scrollIntoView({
                        block: "nearest",
                      });
                    }}
                    style={{
                      left: `${left / 10}%`,
                      top: `${top / 10}%`,
                      width: `${(right - left) / 10}%`,
                      height: `${(bottom - top) / 10}%`,
                    }}
                  >
                    <span aria-hidden="true">{region.readingOrder}</span>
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
              <strong>
                {selected.readingOrder} · {selected.label}
              </strong>
              <p className="coords">
                Bounds [{selected.bbox.join(", ")}] · 0–1000
              </p>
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
              <p className="ocr-text">
                {selected.text.trim() || "No text returned for this region."}
              </p>
            </div>
          )}
          <h5>Regions in reading order</h5>
          {regions.length ? (
            <ol ref={list}>
              {regions.map((region) => (
                <li key={region.id}>
                  <button
                    type="button"
                    aria-pressed={selected?.id === region.id}
                    onClick={() => {
                      setSelectedId(region.id);
                      const pane = canvas.current;
                      const sheet =
                        pane?.querySelector<HTMLElement>(".vlm-layout-page");
                      if (pane && sheet) {
                        const [x, y, right, bottom] = region.bbox;
                        pane.scrollTo({
                          left:
                            sheet.offsetLeft +
                            (sheet.offsetWidth * (x + right)) / 2000 -
                            pane.clientWidth / 2,
                          top:
                            sheet.offsetTop +
                            (sheet.offsetHeight * (y + bottom)) / 2000 -
                            pane.clientHeight / 2,
                        });
                      }
                    }}
                  >
                    <span>{region.readingOrder}</span> {region.label}
                    {agentic && region.reviewRequired && (
                      <strong> · Review</strong>
                    )}
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <p>No regions detected on this page.</p>
          )}
        </div>
      </div>
    </section>
  );
}
