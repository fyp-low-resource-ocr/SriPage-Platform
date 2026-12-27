import { useState } from "react";

type Snapshot = { label: string; bbox: number[]; text: string };
type Agentic = {
  model: string;
  regions: Record<string, {
    classificationConfidence?: number;
    correctionAttempts: number;
    origin: string;
    history: { operation: string; accepted: boolean; before: Snapshot[]; after: Snapshot[] }[];
  }>;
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
    (output as { fields?: { layout?: Layout; ocrModel?: unknown; agentic?: Agentic } } | null)
      ?.fields ?? {};
  if (
    layout?.metadata?.sourceRender &&
    Number.isSafeInteger(layout.metadata.pages) &&
    layout.metadata.pages > 0 &&
    Array.isArray(layout.annotations)
  ) {
    return { layout, agentic, ocrModel: typeof ocrModel === "string" ? ocrModel : undefined };
  }
}

export function VlmLayout({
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
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string>();
  const [previewStatus, setPreviewStatus] = useState<"loading" | "loaded" | "error">("loading");
  const { pages, sourceRender } = layout.metadata;
  const regions = layout.annotations
    .filter((region) => region.page === page)
    .sort((a, b) => a.readingOrder - b.readingOrder);
  const selected =
    regions.find((region) => region.id === selectedId) ??
    (ocrModel ? regions.find((region) => region.text.trim()) ?? regions[0] : undefined);
  const trace = selected && agentic?.regions[selected.id];
  const dimensions =
    sourceRender.pagePixels?.[page - 1] ??
    (page === 1 ? sourceRender.page1Pixels : undefined);

  function changePage(nextPage: number) {
    setPreviewStatus("loading");
    setPage(nextPage);
    setSelectedId(undefined);
  }

  return (
    <section className="vlm-layout" aria-labelledby="vlm-layout-title">
      <div className="vlm-layout-heading">
        <div>
          <h4 id="vlm-layout-title">{ocrModel ? "Layout and OCR" : "Detected layout"}</h4>
          {agentic && <p>Agent {agentic.model}</p>}
          {ocrModel && <p>OCR model {ocrModel}</p>}
          <p aria-live="polite">
            Page {page} of {pages} · {regions.length} detected{" "}
            {regions.length === 1 ? "region" : "regions"}
          </p>
        </div>
        {pages > 1 && (
          <div className="vlm-layout-nav">
            <button type="button" disabled={page === 1} onClick={() => changePage(page - 1)}>
              Previous page
            </button>
            <button type="button" disabled={page === pages} onClick={() => changePage(page + 1)}>
              Next page
            </button>
          </div>
        )}
      </div>
      <div className="vlm-layout-body">
        <div className="vlm-layout-canvas">
          <div
            className="vlm-layout-page"
            role="group"
            aria-label={`Bounding boxes for page ${page}`}
            style={{
              aspectRatio: previewStatus === "loading" && dimensions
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
                {previewStatus === "loading" ? "Loading page preview…" : "Page preview unavailable."}
              </p>
            )}
            {previewStatus === "loaded" && regions.map((region) => {
              const [left, top, right, bottom] = region.bbox;
              return (
                <button
                  type="button"
                  key={region.id}
                  className="vlm-region"
                  aria-label={`Region ${region.readingOrder} · ${region.label}`}
                  aria-pressed={selected?.id === region.id}
                  onClick={() => setSelectedId(region.id)}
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
          <h5>Regions in reading order</h5>
          {regions.length ? (
            <ol>
              {regions.map((region) => (
                <li key={region.id}>
                  <button
                    type="button"
                    aria-pressed={selected?.id === region.id}
                    onClick={() => setSelectedId(region.id)}
                  >
                    <span>{region.readingOrder}</span> {region.label}
                    {agentic && region.reviewRequired && <strong> · Review</strong>}
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <p>No regions detected on this page.</p>
          )}
          {selected && (
            <div className="vlm-region-details" aria-live="polite">
              <strong>{selected.readingOrder} · {selected.label}</strong>
              {trace && (
                <>
                  <p>{selected.reviewRequired ? "Needs human review" : "Checked"} · {trace.origin === "qwen" ? "Qwen" : "PaddleOCR"} · {trace.correctionAttempts} correction attempts</p>
                  {trace.classificationConfidence !== undefined && (
                    <p>Classification confidence (estimate) {Math.round(trace.classificationConfidence * 100)}%</p>
                  )}
                  {trace.history.length > 0 && (
                    <details key={selected.id}>
                      <summary>Modification history ({trace.history.length})</summary>
                      {trace.history.map((event, i) => (
                        <div key={i}>
                          <strong>{event.operation.replaceAll("_", " ")} · {event.accepted ? "Accepted" : "Rejected"}</strong>
                          {(["before", "after"] as const).map((stage) =>
                            event[stage].map((item, j) => (
                              <p key={stage + j}>{stage === "before" ? "Before" : "Proposed"} · {item.label} [{item.bbox.join(", ")}] {item.text}</p>
                            ))
                          )}
                        </div>
                      ))}
                    </details>
                  )}
                </>
              )}
              <p>{selected.text.trim() || "No text returned for this region."}</p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
