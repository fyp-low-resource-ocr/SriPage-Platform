import { useEffect, useRef, useState } from "react";

export function CopyButton({
  value,
  label = "Copy",
}: {
  value: string;
  label?: string;
}) {
  const [status, setStatus] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("Copied");
    } catch {
      setStatus("Copy failed");
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setStatus(""), 2000);
  }
  return (
    <button className="copy" onClick={copy} aria-live="polite">
      {status || label}
    </button>
  );
}

function Branch({
  name,
  value,
  depth = 0,
}: {
  name: string;
  value: unknown;
  depth?: number;
}) {
  const [open, setOpen] = useState(depth < 2);
  const pair = <b>{name}</b>;
  if (value === null || typeof value !== "object")
    return (
      <div className="leaf">
        {pair} <span data-type={typeof value}>{JSON.stringify(value)}</span>
      </div>
    );
  const entries = Object.entries(value);
  return (
    <div className="branch">
      <button aria-expanded={open} onClick={() => setOpen(!open)}>
        <span aria-hidden="true">{open ? "▾" : "▸"}</span> {pair}{" "}
        <small>
          {Array.isArray(value)
            ? "[" + entries.length + "]"
            : "{" + entries.length + "}"}
        </small>
      </button>
      {open && (
        <div>
          {entries.map(([key, item]) => (
            <Branch key={key} name={key} value={item} depth={depth + 1} />
          ))}
        </div>
      )}
    </div>
  );
}

export function JsonOutput({ output }: { output: unknown }) {
  const [tree, setTree] = useState(false);
  const raw = JSON.stringify(output, null, 2);
  return (
    <>
      <div className="output-tools">
        <button onClick={() => setTree(!tree)}>
          {tree ? "Show raw JSON" : "Explore fields"}
        </button>
        <CopyButton value={raw} label="Copy JSON" />
      </div>
      {tree ? (
        <div className="output tree">
          <Branch name="Result" value={output} />
        </div>
      ) : (
        <pre tabIndex={0} className="output">
          {raw}
        </pre>
      )}
    </>
  );
}
