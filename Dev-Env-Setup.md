# Local development

Install Docker with Compose, Node.js 22 or later, pnpm, and Poppler. The API and worker use Poppler's `pdfinfo` and `pdftoppm` for PDFs. Install it with `brew install poppler` on macOS or `sudo apt install poppler-utils` on Debian and Ubuntu.

From the repository root, start PostgreSQL, Silo, Redis, and the dummy model endpoints:

```sh
docker compose -f docker-compose.dev.yml up -d --wait
cp -n backend/.env.example backend/.env
cp -n frontend/.env.example frontend/.env.local
pnpm --dir backend install --frozen-lockfile
pnpm --dir frontend install --frozen-lockfile
```

If you already have a `backend/.env`, copy the six `VLM_*` settings from [backend/.env.example](./backend/.env.example) into it to use the local stubs. Both the API and the worker load that file.

Open three terminals at the repository root and run one command in each:

| Terminal | Command                                                |
| -------- | ------------------------------------------------------ |
| Backend  | `pnpm --dir backend start:dev`                       |
| Worker   | `pnpm --dir backend exec ts-node src/worker-main.ts` |
| Frontend | `pnpm --dir frontend dev --port 3001`                |

Open [http://localhost:3001](http://localhost:3001) and upload a PDF, PNG, or JPEG with the VLM parser. Each page should show one sample region with “Dummy OCR text”. The region and text are fixed fixtures. Restart the worker after changing backend code or its environment.

To stop the setup, press Ctrl+C in each terminal and run:

```sh
docker compose -f docker-compose.dev.yml down
```

See [DEVELOPMENT.md](./DEVELOPMENT.md) for troubleshooting and service inspection.
