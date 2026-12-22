"""Development-only layout and OCR endpoints for the native worker."""

import json
from email import policy
from email.parser import BytesParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit


def dummy_layout(query):
    return {
        "metadata": {
            "schemaVersion": "1.1",
            "id": query.get("document_id", ["dev-document"])[0],
            "name": query.get("name", ["document"])[0],
            "source": query.get("source", ["document"])[0],
            "pages": 1,
            "coordinateSystem": {
                "type": "normalized",
                "range": [0, 1000],
                "origin": "top-left",
                "bboxFormat": "[x1, y1, x2, y2]",
            },
            "sourceRender": {"page1Pixels": [800, 1100]},
            "importantNote": "Development stub: layout and OCR results are synthetic.",
        },
        "annotations": [
            {
                "id": "r001",
                "page": 1,
                "readingOrder": 1,
                "label": "text",
                "text": "",
                "bbox": [100, 100, 900, 250],
            },
        ],
    }


def dummy_ocr(content_type, body):
    headers = f"Content-Type: {content_type}\r\n\r\n".encode()
    message = BytesParser(policy=policy.default).parsebytes(headers + body)
    fields = {
        part.get_param("name", header="Content-Disposition"): part
        for part in message.iter_parts()
    }
    layout = json.loads(fields["layout"].get_payload(decode=True))
    for region in layout["annotations"]:
        region["text"] = "Dummy OCR text"
    return layout


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/health":
            self.respond(200, {"status": "ok"})
        else:
            self.send_error(404)

    def do_POST(self):
        url = urlsplit(self.path)
        if url.path not in ("/v1/layout", "/v1/ocr"):
            self.send_error(404)
            return
        if self.headers.get("Authorization") != "Bearer dev":
            self.send_error(401)
            return

        try:
            length = int(self.headers["Content-Length"])
            if length <= 0:
                raise ValueError("Empty request")
            if length > 32 * 1024 * 1024:
                self.send_error(413)
                return
            body = self.rfile.read(length)
            result = (
                dummy_layout(parse_qs(url.query))
                if url.path == "/v1/layout"
                else dummy_ocr(self.headers["Content-Type"], body)
            )
        except (KeyError, TypeError, ValueError):
            self.send_error(400, "Invalid stub request")
            return
        self.respond(200, result)

    def respond(self, status, payload):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", 8000), Handler).serve_forever()
