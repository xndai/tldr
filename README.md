# TLDR

TLDR is a web app for browsing, searching, and taking notes on academic papers stored as PDFs. This repo currently contains the backend API scaffold (Fastify + SQLite) for the Stage 1 MVP.

## Features (Stage 1)

- Split view UI support: list of papers + PDF reader.
- Searchable paper list (title/author/filename).
- Resume reading from last page + normalized scroll position.
- PDF streaming endpoint with range requests.

## Requirements

- Node.js (LTS recommended)
- SQLite (embedded via `better-sqlite3`)

## Environment Variables

- `TLDR_DB_PATH`: SQLite file path (example: `$TLDR_SERVICE_ROOT/data/tldr.sqlite`).
- `TLDR_DOCUMENT_ROOT`: service root used to resolve relative PDF paths.
- `TLDR_PORT`: API server port (default: `3000`).
- `TLDR_HOST`: bind address (default: `0.0.0.0`).
- `TLDR_SERVICE_ROOT`: deploy destination used by `deploy.sh`.
- `GEMINI_API_KEY`: Gemini API key (can be loaded from `.env`).
- `GROBID_URL`: GROBID endpoint used for metadata extraction when configured.
 
An `.env.example` file in the repo root shows a minimal local setup using relative paths.

## Local Development

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
```

## Deploy

```bash
export TLDR_SERVICE_ROOT=/path/to/tldr-service
./deploy.sh
```

On first deploy (or when dependencies change), `deploy.sh` runs `npm ci --omit=dev` in the service root.

## Run (Deployed)

```bash
cd "$TLDR_SERVICE_ROOT"
export TLDR_DB_PATH="$TLDR_SERVICE_ROOT/data/tldr.sqlite"
export TLDR_DOCUMENT_ROOT="$TLDR_SERVICE_ROOT"
export TLDR_PORT=3000
node dist/server.js
```

## Web UI

The backend serves a simple split-view UI at `http://localhost:3000/`. It calls the API endpoints directly and uses PDF.js via CDN.

## Add a Paper

1) Copy a PDF into `"$TLDR_SERVICE_ROOT/data/papers"`.
2) Register it via the API:

```bash
curl -X POST http://localhost:3000/api/papers \
  -H "Content-Type: application/json" \
  -d '{"pdfPath":"data/papers/your.pdf"}'
```

## Reindex Metadata

If older entries used filenames as titles, re-run metadata extraction:

```bash
export TLDR_DB_PATH="/home/dexi/services/tldr/data/tldr.sqlite"
export TLDR_DOCUMENT_ROOT="/home/dexi/services/tldr/data/papers"
npm run reindex:metadata
```

## Upload PDFs to Gemini File Store

Populate `gemini_file_id` for existing papers:

```bash
export TLDR_DB_PATH="/home/dexi/services/tldr/data/tldr.sqlite"
export TLDR_DOCUMENT_ROOT="/home/dexi/services/tldr/data/papers"
export GEMINI_API_KEY="your_key_here"
npm run gemini:upload
```

## API Endpoints

- `GET /api/papers?q=...`: list/search papers.
- `GET /api/papers/:paperId`: paper details + last reading position.
- `PUT /api/papers/:paperId/reading-position`: update reading position.
- `GET /api/papers/:paperId/file`: stream the PDF.
- `POST /api/papers`: add a paper by relative path.

Example search with spaces:

```bash
curl "http://localhost:3000/api/papers?q=large%20language%20models"
```

## Notes

- PDF paths are stored relative to `TLDR_DOCUMENT_ROOT`.
- `last_scroll_y` is normalized 0..1 within the last viewed page.
