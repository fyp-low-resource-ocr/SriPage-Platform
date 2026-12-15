import { Icon } from "../../header";

export function SampleDocument() {
  return (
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
  );
}
