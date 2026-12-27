import { useState } from "react";
import type { Agentic } from "./vlm-layout";

const tools = {
  parse_layout: [
    "Detect layout",
    "PaddleOCR",
    "M4 3h16v18H4zM8 7h8M8 11h3v6H8zM15 11v6",
  ],
  crop_region: ["Crop region", "Image tools", "M6 3v15h15M3 6h15v15"],
  recognize_text: [
    "Recognize text",
    "Surya OCR",
    "M4 8V4h4m8 0h4v4m0 8v4h-4m-8 0H4v-4M8 9h8m-4 0v7m-2 0h4",
  ],
  add_region: ["Add region", "Layout editor", "M4 4h16v16H4zM12 8v8m-4-4h8"],
  modify_boundary: [
    "Adjust boundary",
    "Layout editor",
    "M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5M8 8h8v8H8z",
  ],
  merge_regions: [
    "Merge regions",
    "Layout editor",
    "M5 20v-4l7-7 7 7v4M12 9V3m-4 4 4-4 4 4",
  ],
  split_region: [
    "Split region",
    "Layout editor",
    "M12 21v-6L4 7V3m8 12 8-8V3M1 6l3-3 3 3m10 0 3-3 3 3",
  ],
} as const;

export type ToolCall = {
  tool: keyof typeof tools;
  page: number;
  inputs: string[];
  outputs: string[];
  durationMs: number;
  characters?: number;
  outcome: "completed" | "accepted" | "rejected";
};

function duration(ms: number) {
  return ms === 0
    ? "<1 ms"
    : ms < 1000
      ? ms + " ms"
      : (ms / 1000).toFixed(2) + " s";
}

function groupCalls(calls: ToolCall[]) {
  const groups: { start: number; items: ToolCall[] }[] = [];
  calls.forEach((call, i) => {
    const last = groups.at(-1);
    if (
      call.tool === "crop_region" &&
      last?.items[0].tool === call.tool &&
      last.items[0].page === call.page
    )
      last.items.push(call);
    else groups.push({ start: i + 1, items: [call] });
  });
  return groups;
}

function plural(n: number, label: string) {
  return label + (n === 1 ? "" : "s");
}
function total(n: number, label: string) {
  return n.toLocaleString() + " " + plural(n, label);
}
function summary(call: ToolCall, count: number) {
  switch (call.tool) {
    case "parse_layout":
      return total(call.outputs.length, "region") + " detected";
    case "crop_region":
      return count === 1 ? "1 image crop" : count + " image crops";
    case "recognize_text":
      return (
        total(call.inputs.length, "region") +
        (call.characters == null
          ? ""
          : " · " + total(call.characters, "character"))
      );
    default:
      return call.outputs.length
        ? call.inputs.length + " → " + total(call.outputs.length, "region")
        : "No change applied";
  }
}

export function ToolCalls({ audit }: { audit: Agentic }) {
  const calls = audit.calls ?? [];
  const [page, setPage] = useState(0);
  const pages = Array.from(new Set(calls.map((c) => c.page)));
  const groups = groupCalls(calls).filter(
    (g) => !page || g.items[0].page === page,
  );
  const visible = page ? calls.filter((c) => c.page === page) : calls;
  const ocr = visible.filter((c) => c.tool === "recognize_text").length;
  const accepted = visible.filter((c) => c.outcome === "accepted").length;
  const rejected = visible.filter((c) => c.outcome === "rejected").length;
  const edited = Object.entries(audit.regions).filter(
    ([, r]) => r.history.length,
  );
  return (
    <section className="call-panel" aria-label="Agent tool calls">
      <header>
        <div>
          <small>{audit.model}</small>
          <h3>{calls.length ? "Tool activity" : "Region history"}</h3>
        </div>
        {pages.length > 1 && (
          <select
            aria-label="Tool calls by page"
            value={page}
            onChange={(e) => setPage(Number(e.target.value))}
          >
            <option value={0}>All pages</option>
            {pages.map((p) => (
              <option key={p} value={p}>
                Page {p}
              </option>
            ))}
          </select>
        )}
      </header>
      {!calls.length ? (
        <div className="prior-edits">
          <p>
            This result has no tool log.{" "}
            {edited.length
              ? "Saved edits are listed by region."
              : "No region edits were recorded."}
          </p>
          {edited.map(([id, region]) => (
            <details key={id}>
              <summary>
                {id} · {total(region.history.length, "edit")}
              </summary>
              {region.history.map((event, i) => (
                <p key={i}>
                  {event.operation.replaceAll("_", " ")} ·{" "}
                  {event.accepted ? "Accepted" : "Rejected"}
                </p>
              ))}
            </details>
          ))}
        </div>
      ) : (
        <>
          <div className="call-stats">
            <span>
              <b>{visible.length}</b> {plural(visible.length, "tool call")}
            </span>
            <span>
              <b>{ocr}</b> {plural(ocr, "OCR call")}
            </span>
            <span>
              <b>{accepted}</b> {plural(accepted, "edit")} accepted
            </span>
            <span>
              <b>{rejected}</b> {plural(rejected, "edit")} rejected
            </span>
          </div>
          <div className="call-list" key={page}>
            {groups.map(({ start, items }, i) => {
              const first = items[0],
                [name, provider, path] = tools[first.tool];
              const count = items.length;
              return (
                <div key={start}>
                  {groups[i - 1]?.items[0].page !== first.page && (
                    <h4>Page {first.page}</h4>
                  )}
                  <details
                    className="tool-event"
                    data-tool={first.tool}
                    style={{ animationDelay: Math.min(i, 8) * 45 + "ms" }}
                  >
                    <summary>
                      <span className="tool-symbol">
                        <svg
                          width="20"
                          height="20"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.65"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d={path} />
                        </svg>
                      </span>
                      <span className="tool-name">
                        <b>
                          {name}
                          {count > 1 && " × " + count}
                        </b>
                        <code>{first.tool}</code>
                      </span>
                      <span className="tool-summary">
                        {summary(first, count)}
                      </span>
                      <span className="tool-state" data-state={first.outcome}>
                        {first.outcome}
                      </span>
                      <time>
                        {duration(items.reduce((n, c) => n + c.durationMs, 0))}
                      </time>
                      <i aria-hidden="true" />
                    </summary>
                    <div className="call-detail">
                      <strong>{provider}</strong>
                      {items.map((call, j) => (
                        <div className="call-io" key={j}>
                          <code>
                            #{start + j} · {duration(call.durationMs)}
                          </code>
                          <p>
                            Input{" "}
                            <span>
                              {call.inputs.join(", ") || "Page " + call.page}
                            </span>
                          </p>
                          <p>
                            {call.outcome === "rejected"
                              ? "Proposed"
                              : "Output"}{" "}
                            <span>
                              {call.tool === "crop_region"
                                ? "Image crop"
                                : call.outputs.join(", ") || "None"}
                            </span>
                          </p>
                        </div>
                      ))}
                    </div>
                  </details>
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
