import Link from "next/link";
import { useEffect, useState } from "react";
import { getVlmResult, ResultViewer } from "./tasks/[id]/vlm-layout";

export type Job = {
  id: string;
  filename: string;
  mimeType: string;
  size: number | string;
  method: string;
  runtime: "cpu" | "gpu";
  status: "queued" | "processing" | "completed" | "failed" | "cancelled";
  queuePosition: number | null;
  result: unknown;
  error: string | null;
  createdAt: string;
  pipeline?: {
    parseStartedAt?: string;
    saveStartedAt?: string;
    finishedAt?: string;
    failedStage?: "parse" | "save";
    parsedOutput?: unknown;
  } | null;
};

const statusLabels = {
  queued: "Queued",
  processing: "Processing",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
  pending: "Pending",
  unknown: "Unavailable",
};

const dateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "medium",
});

export function isActiveJob(job: Job) {
  return job.status === "queued" || job.status === "processing";
}

function duration(start?: string, end?: string | number | null) {
  if (!start || end == null) return "—";
  const seconds = Math.max(
    0,
    ((typeof end === "number" ? end : Date.parse(end)) - Date.parse(start)) /
      1000,
  );
  if (seconds < 1) return `${Math.round(seconds * 1000)} ms`;
  if (seconds < 60) return `${Math.floor(seconds)} s`;
  if (seconds < 3600)
    return `${Math.floor(seconds / 60)}m ${Math.floor(seconds % 60)}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}

function Timestamp({ value }: { value?: string }) {
  return value ? (
    <time dateTime={value}>{dateFormat.format(new Date(value))}</time>
  ) : (
    "—"
  );
}

export function PipelineInspector({
  job,
  pagePreviewBase,
  stale,
  cancelling,
  cancelError,
  onCancel,
}: {
  job: Job;
  pagePreviewBase: string;
  stale: boolean;
  cancelling: boolean;
  cancelError: string;
  onCancel: () => void;
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [now, setNow] = useState<number | null>(null);
  const active = isActiveJob(job);

  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    const firstTick = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 1000);
    return () => {
      window.clearTimeout(firstTick);
      window.clearInterval(timer);
    };
  }, [active]);

  const {
    parseStartedAt,
    saveStartedAt,
    finishedAt,
    failedStage,
    parsedOutput,
  } = job.pipeline ?? {};
  const parserOutput = parsedOutput ?? job.result;
  const isAgentic = job.method === "agentic";
  const hasLayout = isAgentic || job.method === "vlm";
  const vlmResult = hasLayout ? getVlmResult(parserOutput) : undefined;
  const document = {
    filename: job.filename,
    mimeType: job.mimeType,
    sizeBytes: Number(job.size),
  };
  const parserInput = { ...document, method: job.method, runtime: job.runtime };
  const stages = [
    {
      id: "queue",
      label: "Queue",
      status:
        job.status === "queued" || job.status === "cancelled"
          ? job.status
          : parseStartedAt ||
              job.status === "completed" ||
              job.status === "processing"
            ? "completed"
            : "unknown",
      start: job.createdAt,
      end:
        parseStartedAt ?? (job.status === "cancelled" ? finishedAt : undefined),
      input: document,
      output: parseStartedAt ? parserInput : null,
      handoff: hasLayout
        ? "The worker passes the uploaded document to the layout parser."
        : "The worker passes the uploaded document reference and parser configuration to Parse.",
    },
    {
      id: "parse",
      label: isAgentic
        ? "Agentic OCR"
        : vlmResult?.ocrModel
          ? "Layout and OCR"
          : hasLayout
            ? "Layout parser"
            : "Parse",
      status:
        failedStage === "parse"
          ? "failed"
          : saveStartedAt || job.status === "completed"
            ? "completed"
            : parseStartedAt
              ? "processing"
              : active && job.status === "processing"
                ? "unknown"
                : job.status === "failed"
                  ? "unknown"
                  : "pending",
      start: parseStartedAt,
      end: saveStartedAt ?? (failedStage === "parse" ? finishedAt : undefined),
      input: parseStartedAt || job.status === "completed" ? parserInput : null,
      output: parserOutput,
      handoff: hasLayout
        ? "Detected regions are saved as layout JSON."
        : "The demo parser returns sample JSON to Save result.",
    },
    {
      id: "save",
      label: "Save result",
      status:
        failedStage === "save"
          ? "failed"
          : job.status === "completed"
            ? "completed"
            : saveStartedAt
              ? "processing"
              : job.status === "failed" && !failedStage
                ? "unknown"
                : "pending",
      start: saveStartedAt,
      end: saveStartedAt ? finishedAt : undefined,
      input: parserOutput,
      output:
        job.status === "completed" && job.result != null
          ? { format: "JSON", available: true }
          : null,
      handoff: "The worker saves the result as JSON.",
    },
  ] as const;
  const defaultStage =
    stages.find(
      (stage) =>
        stage.status === "failed" ||
        stage.status === "processing" ||
        stage.status === "queued",
    )?.id ??
    (vlmResult ? "parse" : job.status === "completed" ? "save" : "queue");

  return (
    <section className="pipeline-screen" aria-labelledby="pipeline-title">
      <Link className="pipeline-back" href="/">
        ← Back to files
      </Link>
      <header className="pipeline-overview">
        <div className="pipeline-heading">
          <div>
            <h1 id="pipeline-title">{job.filename}</h1>
          </div>
          <span
            className="pipeline-status"
            data-status={job.status}
            role="status"
          >
            {statusLabels[job.status]}
          </span>
        </div>
        <dl className="pipeline-metadata">
          <div>
            <dt>Method</dt>
            <dd>
              {job.method} · {hasLayout ? "Layout parsing" : "Demo parser"}
            </dd>
          </div>
          <div>
            <dt>{hasLayout ? "Worker runtime" : "Runtime"}</dt>
            <dd>{job.runtime?.toUpperCase() ?? "—"}</dd>
          </div>
          <div>
            <dt>Elapsed</dt>
            <dd>{duration(job.createdAt, active ? now : finishedAt)}</dd>
          </div>
          {job.status === "queued" && (
            <div>
              <dt>Queue position</dt>
              <dd>{job.queuePosition ?? "Waiting"}</dd>
            </div>
          )}
        </dl>
      </header>

      {job.method === "vlm" &&
        job.status === "processing" &&
        parserOutput == null && (
          <div className="vision-progress" role="status">
            <div aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
              <i />
            </div>
            <p>Analyzing document layout…</p>
          </div>
        )}
      {active && stale && (
        <p className="pipeline-notice" role="status">
          Updates are temporarily unavailable. Showing the last received status.
        </p>
      )}
      {cancelError && (
        <p className="pipeline-notice" role="alert">
          {cancelError}
        </p>
      )}
      {job.status === "failed" && (
        <p className="pipeline-notice" role="alert">
          {failedStage && (
            <strong>
              {stages.find(({ id }) => id === failedStage)?.label} failed.{" "}
            </strong>
          )}
          {job.error ?? "Processing failed."}
        </p>
      )}
      {!job.pipeline && job.status !== "queued" && (
        <p className="pipeline-notice">
          Stage timings are unavailable for this job.
        </p>
      )}

      {parserOutput != null && (
        <ResultViewer
          output={parserOutput}
          result={vlmResult}
          pagePreviewBase={pagePreviewBase}
          filename={job.filename}
        />
      )}
      <h2 className="stage-title">Processing pipeline</h2>
      <ol className="pipeline-stages">
        {stages.map((stage) => {
          const open =
            expanded[stage.id] ??
            (stage.id === defaultStage && job.status !== "completed");
          const panelId = `pipeline-${job.id}-${stage.id}`;
          const running =
            stage.status === "queued" || stage.status === "processing";
          return (
            <li key={stage.id} data-status={stage.status}>
              <div className="pipeline-stage">
                <h3>
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={panelId}
                    onClick={() =>
                      setExpanded((current) => ({
                        ...current,
                        [stage.id]: !open,
                      }))
                    }
                  >
                    <span className="pipeline-stage-name">{stage.label}</span>
                    <span className="pipeline-stage-duration">
                      {duration(
                        stage.start,
                        stage.end ?? (running ? now : undefined),
                      )}
                    </span>
                    <span
                      className="pipeline-status"
                      data-status={stage.status}
                    >
                      {statusLabels[stage.status]}
                    </span>
                    <span className="pipeline-chevron" aria-hidden="true" />
                  </button>
                </h3>
                <div
                  id={panelId}
                  hidden={!open}
                  className="pipeline-stage-details"
                >
                  {open && (
                    <>
                      <dl className="pipeline-metadata pipeline-times">
                        <div>
                          <dt>Started</dt>
                          <dd>
                            <Timestamp value={stage.start} />
                          </dd>
                        </div>
                        <div>
                          <dt>Finished</dt>
                          <dd>
                            <Timestamp value={stage.end} />
                          </dd>
                        </div>
                      </dl>
                      <div className="pipeline-payloads">
                        {(
                          [
                            ["Input", stage.input],
                            ["Output", stage.output],
                          ] as const
                        ).map(([label, value]) => (
                          <div key={label}>
                            <h4>{label}</h4>
                            {value == null ? (
                              <p>
                                {running ? "Waiting for data" : "Unavailable"}
                              </p>
                            ) : (
                              <pre
                                tabIndex={0}
                                aria-label={`${stage.label} ${label.toLowerCase()}`}
                              >
                                {JSON.stringify(value, null, 2)}
                              </pre>
                            )}
                          </div>
                        ))}
                      </div>
                      <p className="pipeline-handoff">{stage.handoff}</p>
                    </>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      {job.status === "queued" && (
        <button
          className="cancel-button pipeline-cancel"
          type="button"
          disabled={cancelling}
          onClick={onCancel}
        >
          {cancelling ? "Cancelling…" : "Cancel parsing"}
        </button>
      )}
    </section>
  );
}
