"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  isActiveJob,
  PipelineInspector,
  type Job,
} from "../../pipeline-inspector";
import { SampleDocument } from "./result-screen";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";

export default function TaskPage() {
  const { id } = useParams<{ id: string }>();
  return <TaskDetails key={id} id={id} />;
}

function TaskDetails({ id }: { id: string }) {
  const endpoint = `${API}/jobs/${encodeURIComponent(id)}`;
  const [job, setJob] = useState<Job | null>(null);
  const [stale, setStale] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState("");

  useEffect(() => {
    if (cancelling) return;

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const response = await fetch(endpoint, {
          cache: "no-store",
          credentials: "include",
          signal: controller.signal,
        });
        if (response.status === 404 || response.status === 400) {
          if (controller.signal.aborted) return;
          setJob(null);
          setUnavailable(true);
          return;
        }
        if (!response.ok) throw new Error("Task request failed");

        const latest: Job = await response.json();
        if (controller.signal.aborted) return;
        setJob(latest);
        setStale(false);
        if (!isActiveJob(latest)) return;
      } catch {
        if (controller.signal.aborted) return;
        setStale(true);
      }
      timer = setTimeout(refresh, 2000);
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [endpoint, cancelling]);

  async function cancelJob() {
    if (job?.status !== "queued" || cancelling) return;
    setCancelling(true);
    setCancelError("");
    try {
      const response = await fetch(endpoint, {
        method: "DELETE",
        credentials: "include",
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.message ?? "Unable to cancel parsing");
      }
      setJob(await response.json());
      setStale(false);
    } catch (error) {
      setCancelError(
        error instanceof Error ? error.message : "Unable to cancel parsing",
      );
    } finally {
      setCancelling(false);
    }
  }

  if (!job) {
    return (
      <main className="pipeline-screen">
        <Link className="pipeline-back" href="/">
          ← Back to files
        </Link>
        <div className="pipeline-overview" role="status">
          {unavailable
            ? "This task is unavailable in this browser."
            : stale
              ? "Unable to load the task. Retrying…"
              : "Loading task…"}
        </div>
      </main>
    );
  }

  return (
    <main>
      <PipelineInspector
        job={job}
        pagePreviewBase={`${endpoint}/pages`}
        stale={stale}
        cancelling={cancelling}
        cancelError={cancelError}
        onCancel={() => void cancelJob()}
      />
      {job.status === "completed" && job.method !== "vlm" && (
        <div className="result-screen">
          <SampleDocument />
        </div>
      )}
    </main>
  );
}
