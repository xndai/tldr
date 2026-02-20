# Repository Guidelines

TLDR is a web application for browsing, searching, and writing notes on academic papers stored as PDFs. This guide covers the expected structure, workflow, and contribution standards.

## Project Structure & Module Organization

Organize the app as a typical web product with clear separation between UI, services, and storage:

- `src/`: application code.
- `src/components/`: reusable UI components.
- `src/pages/` or `src/routes/`: page-level views and routing.
- `src/services/`: search, PDF parsing/indexing, and API clients.
- `src/store/`: application state management.
- `src/assets/`: static assets (icons, styles).
- `tests/`: unit/integration tests.
- `docs/`: architecture notes and paper ingestion guidelines.

If you split the codebase into frontend and backend, prefer a clear boundary:

- `apps/web/`: web UI.
- `apps/api/`: backend service (paper catalog, search, reading position).
- `packages/shared/`: shared types and API clients.

Example layout:

```
.
├── src/
│   ├── components/
│   ├── pages/
│   ├── services/
│   ├── store/
│   └── assets/
├── tests/
└── docs/
```

## Database & Storage

The first milestone uses a SQLite backend to record all papers and where their PDFs live on disk. Keep the PDF files outside the database and store only metadata plus a filesystem path.

Example schema:

```
papers (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  authors TEXT,
  page_count INTEGER,
  pdf_path TEXT NOT NULL,
  last_viewed_at TEXT,
  last_page INTEGER,
  last_scroll_y REAL,
  created_at TEXT
)
```

Store paths relative to the service root (for example, `data/papers/2024-01/foo.pdf`). Store timestamps as ISO-8601 strings in UTC (for example, `2024-01-15T10:23:54Z`). `last_scroll_y` is normalized 0..1 within the last viewed page.

For notes and highlights, add a separate table that links a user note to a PDF location. A common approach is per-page coordinates in PDF space:

```
paper_notes (
  id INTEGER PRIMARY KEY,
  paper_id INTEGER NOT NULL,
  note_text TEXT NOT NULL,
  page_number INTEGER NOT NULL,
  rects_json TEXT NOT NULL,
  created_at TEXT
)
```

`rects_json` stores one or more highlight rectangles per note. Each rectangle can be normalized to the page (x, y, width, height) in a 0..1 coordinate system so it renders consistently at different zoom levels. When using PDF.js or a similar renderer, convert these normalized rectangles to viewport coordinates at render time. If text-based anchoring is needed, also store a text selection payload (for example, `text_start`, `text_end`, or selected text) to recover highlights after reflow.

## Stage 1 Scope (MVP)

Focus the first milestone on core browsing and reading:

- Split view UI: left pane lists papers sorted by `last_viewed_at`, right pane renders the selected PDF.
- Search box at the top of the list filters papers by keyword (title, author, or filename).
- Selecting a paper loads the PDF and restores the last read position; if no history exists, open at page 1.
- Reader supports zoom in/out and free scrolling.

## Build, Test, and Development Commands

If the project uses Node tooling, document commands like:

- `npm install`: install dependencies.
- `npm run dev`: run the local web app with hot reload.
- `npm run build`: create a production bundle.
- `npm test`: run the test suite.

Replace these with the actual commands once tooling is added.

## Release Workflow

After any code change, always run:

- `npm run build`
- `./deploy.sh`

## Coding Style & Naming Conventions

Keep code consistent and easy to scan:

- Indentation: 2 spaces for JS/TS.
- Filenames: `kebab-case` for folders, `PascalCase` for React components.
- Module naming: feature-first (e.g., `src/pages/library/`, `src/services/search/`).

When a formatter/linter is chosen, add the exact commands (for example, `npm run lint`, `npm run format`).

## Testing Guidelines

Testing should cover search, PDF handling, and notes flows:

- Unit tests for parsing, indexing, and search ranking.
- Integration tests for PDF ingest → search → note creation.
- Name tests consistently (e.g., `*.spec.ts`, `*.test.ts`).

Document the test runner once configured.

## Commit & Pull Request Guidelines

Use clear, scoped commit messages (for example, `feat(search): add phrase query`). Pull requests should include:

- Purpose and user impact.
- Links to issues or discussions.
- Steps to verify (screens, GIFs, or test output when UI changes).

## Security & Data Handling

PDFs may contain sensitive content. Avoid committing sample papers unless licensed for redistribution. Document any storage locations, retention rules, and access controls when they are introduced.
