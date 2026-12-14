import { Icon } from "../../header";
import type { Job } from "../../pipeline-inspector";

export function ResultScreen({ job }: { job: Job }) {
  const pretty =
    job.result == null ? null : JSON.stringify(job.result, null, 2);
  const copy = () => {
    if (pretty != null) void navigator.clipboard?.writeText(pretty);
  };
  const exportJson = () => {
    if (pretty == null) return;
    const blob = new Blob([pretty], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${job.filename}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="result-screen">
      <section className="result-card">
        <div className="card-heading">
          <div>
            <Icon>data_object</Icon>
            <h2>Extracted Payload</h2>
          </div>
          <div className="card-actions">
            <button disabled={pretty == null} onClick={copy}>
              <Icon>content_copy</Icon> Copy JSON
            </button>
            <button
              className="export-button"
              disabled={pretty == null}
              onClick={exportJson}
            >
              <Icon>download</Icon> Export
            </button>
          </div>
        </div>
        <pre>{pretty ?? "Result unavailable."}</pre>
      </section>
      <section className="result-card source-card">
        <div className="card-heading">
          <div>
            <Icon>description</Icon>
            <h2>Sample Document</h2>
            <span>Page 1 of 1</span>
          </div>
          <div className="card-actions icon-actions">
            <button aria-label="Zoom in">
              <Icon>zoom_in</Icon>
            </button>
            <button aria-label="Zoom out">
              <Icon>zoom_out</Icon>
            </button>
          </div>
        </div>
        <div className="document-area">
          <div className="document">
            <div className="doc-brand">
              ACME GLOBAL
              <br />
              <small>LOGISTICS</small>
            </div>
            <div className="doc-title">INVOICE</div>
            <div className="doc-rule" />
            <div className="doc-lines">
              <i />
              <i />
              <i />
              <i />
              <i />
              <i />
              <i />
            </div>
            <div className="doc-table">
              <i />
              <i />
              <i />
              <i />
              <i />
              <i />
            </div>
            <div className="doc-total">TOTAL&nbsp;&nbsp; $4,750.00</div>
            <div className="bounding-box vendor-box" />
            <div className="bounding-box date-box" />
            <div className="bounding-box total-box" />
          </div>
        </div>
      </section>
    </div>
  );
}
