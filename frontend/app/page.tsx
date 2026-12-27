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
  const choose = (e: ChangeEvent<HTMLInputElement>) =>
    setFile(e.target.files?.[0] ?? null);
  const drop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setFile(e.dataTransfer.files?.[0] ?? null);
  };
  return (
    <>
      <main className="dashboard">
        <div className="intro">
          <p>Upload documents to begin parsing.</p>
        </div>
        <label
          className="upload-zone"
          onDragOver={(e) => e.preventDefault()}
          onDrop={drop}
        >
          <input type="file" accept={(method === "vlm" || method === "agentic") ? VLM_ACCEPT : ACCEPT} onChange={choose} />
          <div className="upload-circle">
            <Icon>cloud_upload</Icon>
          </div>
          <h2>{file ? file.name : "Drop documents here to parse"}</h2>
          <p>
            {file
              ? `${(file.size / 1024 / 1024).toFixed(2)} MB ready`
              : (method === "vlm" || method === "agentic")
                ? "PDF, JPEG, and PNG. Images up to 20 MiB."
                : "Supported formats: PDF, CSV, XLSX, and JSON."}
          </p>
          <span className="browse-button">Browse Files</span>
        </label>
        <div className="metrics">
          <div className="metric">
            <div>
              <span>Total Parsed Today</span>
              <Icon>insert_drive_file</Icon>
            </div>
            <strong>{jobs.length ? jobs.length.toLocaleString() : "0"}</strong>
            <em>
              <Icon>trending_up</Icon> 12%
            </em>
          </div>
          <div className="metric">
            <div>
              <span>Avg Extraction Time</span>
              <Icon>timer</Icon>
            </div>
            <strong>1.4s</strong>
            <em>
              <Icon>trending_down</Icon> 0.2s
            </em>
          </div>
          <button
            className="start-button"
            disabled={!file || busy}
            onClick={onUpload}
          >
            {busy ? "Uploading…" : "Start parsing"}
            <Icon>arrow_forward</Icon>
          </button>
        </div>
        <details style={{ marginTop: 12, color: "var(--muted)", fontSize: 12 }}>
          <summary
            style={{ cursor: "pointer", width: "fit-content", opacity: 0.7 }}
          >
            Parsing options
          </summary>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              marginTop: 8,
            }}
          >
            <label htmlFor="parsing-method">Method</label>
            <select
              id="parsing-method"
              style={{
                padding: "6px 26px 6px 8px",
                border: "1px solid var(--soft-line)",
                borderRadius: 4,
                background: "var(--container)",
                color: "var(--text)",
                font: "inherit",
                cursor: "pointer",
              }}
              value={method}
              onChange={(e) => setMethod(e.target.value)}
            >
              <option value="non-vlm">Non-VLM</option>
              <option value="vlm">VLM</option>
              <option value="agentic">Agentic</option>
            </select>
          </div>
        </details>
        {message && <p className="notice">{message}</p>}
        <section className="history-card" aria-labelledby="history-heading">
          <div className="history-heading">
            <div>
              <h2 id="history-heading">Recent files</h2>
              <p>This browser&apos;s history</p>
            </div>
            <Icon>queue</Icon>
          </div>
          {jobs.length === 0 ? (
            <p className="history-empty">Your parsed files will appear here.</p>
          ) : (
            <div className="history-list">
              {jobs.map((job) => (
                <Link className="history-item" key={job.id} href={`/tasks/${encodeURIComponent(job.id)}`}>
                  <span><Icon>description</Icon><span>{job.filename}</span></span>
                  <small>{job.status}</small>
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
      if (!controller.signal.aborted && hasActiveJobs) timeout = setTimeout(poll, 2000);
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
