"use client";

import {
  ChangeEvent,
  DragEvent,
  useCallback,
  useEffect,
  useState,
} from "react";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "./header";
import { isActiveJob, type Job } from "./pipeline-inspector";

const API = "/api";
const ACCEPT =
  ".pdf,.csv,.xlsx,.json,application/pdf,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/json";
const VLM_ACCEPT = ".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg";
function Footer() {
  return (
    <footer>
      <span>© 2026 SriPage. All rights reserved.</span>
      <div>
        <a href="#">Privacy Policy</a>
        <a href="#">Terms of Service</a>
        <a href="#">Help Center</a>
      </div>
    </footer>
  );
}

function UploadScreen({
  jobs,
  file,
  setFile,
  method,
  setMethod,
  onUpload,
  busy,
  message,
}: {
  jobs: Job[];
  file: File | null;
  setFile: (file: File | null) => void;
  method: string;
  setMethod: (method: string) => void;
  onUpload: () => void;
  busy: boolean;
  message: string;
}) {
  const [dragging, setDragging] = useState(false);
  const vision = method !== "non-vlm";
  const completed = jobs.filter((job) => job.status === "completed");
  const times = completed.flatMap(({ pipeline }) => {
    if (!pipeline?.parseStartedAt || !pipeline.saveStartedAt) return [];
    const ms =
      Date.parse(pipeline.saveStartedAt) - Date.parse(pipeline.parseStartedAt);
    return ms >= 0 ? [ms] : [];
  });
  const choose = (e: ChangeEvent<HTMLInputElement>) =>
    setFile(e.target.files?.[0] ?? null);
  const drop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragging(false);
    if (!busy) setFile(e.dataTransfer.files?.[0] ?? null);
  };
  return (
    <>
      <main className="dashboard">
        <div className="intro">
          <div>
            <h1>
              Document <em>parser</em>
            </h1>
            <p>
              Extract text, layout, and structured data from your documents.
            </p>
          </div>
          <svg
            className="wave"
            viewBox="0 0 460 150"
            fill="none"
            stroke="currentColor"
            strokeWidth=".9"
            aria-hidden="true"
          >
            {Array.from({ length: 38 }, (_, i) => (
              <path
                key={i}
                d={`M0 ${90 + i} C100 ${90 - i * 3} 125 ${210 - i * 4} 235 ${80 - i * 1.5} S340 ${150 + i * 2} 460 ${30 + i * 2.6}`}
              />
            ))}
          </svg>
        </div>
        <section className="upload-card" aria-label="Upload document">
          <label
            className="upload-zone"
            data-dragging={dragging}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={drop}
          >
            <input
              type="file"
              aria-label="Browse files"
              disabled={busy}
              accept={vision ? VLM_ACCEPT : ACCEPT}
              onChange={choose}
            />
            <svg
              className="papers"
              width="102"
              height="84"
              viewBox="0 0 102 84"
              fill="var(--surface)"
              stroke="currentColor"
              strokeWidth="1.5"
              aria-hidden="true"
            >
              <rect
                x="21"
                y="15"
                width="45"
                height="60"
                rx="4"
                transform="rotate(-16 44 45)"
                fill="var(--deep)"
              />
              <rect
                x="39"
                y="15"
                width="45"
                height="60"
                rx="4"
                transform="rotate(14 61 45)"
                fill="var(--tint)"
                stroke="var(--accent)"
              />
              <path d="M29 68V9q0-4 4-4h30l13 13v50q0 4-4 4H33q-4 0-4-4Z" />
              <path
                d="M63 5v13h13M38 23h16M38 31h29M38 38h29M38 45h22M38 58h11"
                fill="none"
              />
              <path
                className="scan"
                d="M12 42h80"
                stroke="var(--accent)"
                strokeWidth="2.5"
              />
            </svg>
            <h2>
              {file
                ? file.name
                : dragging
                  ? "Release to select"
                  : "Drop your document here"}
            </h2>
            <p>
              {file
                ? (file.size / 1024 / 1024).toFixed(2) + " MB ready"
                : vision
                  ? "PDF, JPEG, or PNG · Images up to 20 MiB"
                  : "PDF, CSV, XLSX, or JSON"}
            </p>
            <span className="browse-button">
              <svg
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <path d="M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6" />
              </svg>
              {file ? "Change file" : "Browse files"}
            </span>
          </label>
          <div className="settings">
            <label>
              Parsing method
              <select
                disabled={busy}
                id="parsing-method"
                value={method}
                onChange={(e) => setMethod(e.target.value)}
              >
                <option value="non-vlm">Non-VLM</option>
                <option value="vlm">VLM</option>
                <option value="agentic">Agentic</option>
              </select>
            </label>
            <button
              className="start-button"
              disabled={!file || busy}
              onClick={onUpload}
            >
              {busy ? "Uploading…" : "Start parsing"} <Icon>arrow_forward</Icon>
            </button>
          </div>
        </section>
        {message && (
          <p className="pipeline-notice" role="alert">
            {message}
          </p>
        )}
        <section className="history-card" aria-labelledby="history-heading">
          <div className="history-heading">
            <h2 id="history-heading">
              Recent files <small>{jobs.length}</small>
            </h2>
            <p>
              This browser
              {jobs.length > 0 && ` · ${completed.length} completed`}
              {times.length > 0 &&
                ` · ${(times.reduce((a, b) => a + b, 0) / times.length / 1000).toFixed(1)}s avg. extraction`}
            </p>
          </div>
          {jobs.length === 0 ? (
            <p className="history-empty">
              <Icon>queue</Icon> Your parsed files will appear here.
            </p>
          ) : (
            <div className="history-list">
              {jobs.map((job) => (
                <Link
                  className="history-item"
                  key={job.id}
                  href={`/tasks/${encodeURIComponent(job.id)}`}
                >
                  <span>
                    <Icon>description</Icon>
                    <span>{job.filename}</span>
                  </span>
                  <small className="pipeline-status" data-status={job.status}>
                    {job.status}
                  </small>
                  <Icon>arrow_forward</Icon>
                </Link>
              ))}
            </div>
          )}
        </section>
      </main>
      <Footer />
    </>
  );
}

export default function Home() {
  const router = useRouter();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [method, setMethod] = useState("vlm");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const loadJobs = useCallback(async (signal: AbortSignal) => {
    try {
      const response = await fetch(`${API}/jobs`, {
        cache: "no-store",
        credentials: "include",
        signal,
      });
      if (response.ok) setJobs(await response.json());
    } catch {
      // Keep the last history snapshot if refreshing fails.
    }
  }, []);
  const hasActiveJobs = jobs.some(isActiveJob);
  useEffect(() => {
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout>;
    async function poll() {
      await loadJobs(controller.signal);
      if (!controller.signal.aborted && hasActiveJobs)
        timeout = setTimeout(poll, 2000);
    }
    timeout = setTimeout(poll, hasActiveJobs ? 2000 : 0);
    return () => {
      controller.abort();
      clearTimeout(timeout);
    };
  }, [hasActiveJobs, loadJobs]);
  async function upload() {
    if (!file) return;
    setBusy(true);
    setMessage("");
    try {
      const p = await fetch(`${API}/uploads/presign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          filename: file.name,
          mimeType: file.type || "application/octet-stream",
          size: file.size,
        }),
      }).then((r) => r.json());
      const put = await fetch(p.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": file.type || "application/octet-stream" },
        body: file,
      });
      if (!put.ok) throw Error("Upload failed");
      const job = await fetch(`${API}/jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          filename: file.name,
          mimeType: file.type || "application/octet-stream",
          size: file.size,
          inputObjectKey: p.objectKey,
          method,
        }),
      }).then((r) => r.json());
      if (!job.id) throw new Error(job.message ?? "Unable to start parsing");
      router.push(`/tasks/${encodeURIComponent(job.id)}`);
      setFile(null);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <UploadScreen
      jobs={jobs}
      file={file}
      setFile={setFile}
      method={method}
      setMethod={setMethod}
      onUpload={() => void upload()}
      busy={busy}
      message={message}
    />
  );
}
