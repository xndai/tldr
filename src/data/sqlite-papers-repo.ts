import Database from "better-sqlite3";
import {
  IsoTimestamp,
  HighlightRect,
  HighlightNote,
  PaperHighlight,
  PaperDetail,
  PaperId,
  PaperListItem,
  PaperSearchQuery,
  ReadingPosition,
  HighlightAiMessage,
} from "../shared/models.js";
import {
  AddHighlightNoteInput,
  AddHighlightAiMessageInput,
  CreateHighlightInput,
  CreatePaperInput,
  PapersRepository,
} from "./papers-repo.js";

const hasColumn = (
  db: Database.Database,
  tableName: string,
  columnName: string,
): boolean => {
  const rows = db
    .prepare(`PRAGMA table_info(${tableName})`)
    .all() as Array<{ name: string }>;
  return rows.some((row) => row.name === columnName);
};

const ensureSchema = (db: Database.Database): void => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS papers (
      id INTEGER PRIMARY KEY,
      title TEXT NOT NULL,
      authors TEXT,
      page_count INTEGER,
      pdf_path TEXT NOT NULL,
      gemini_file_id TEXT,
      last_gemini_upload_at TEXT,
      last_viewed_at TEXT,
      last_page INTEGER,
      last_scroll_y REAL,
      created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS reading_positions (
      paper_id INTEGER PRIMARY KEY,
      page_number INTEGER NOT NULL,
      scroll_y REAL NOT NULL,
      updated_at TEXT,
      FOREIGN KEY (paper_id) REFERENCES papers(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS paper_highlights (
      id INTEGER PRIMARY KEY,
      paper_id INTEGER NOT NULL,
      page_number INTEGER NOT NULL,
      rects_json TEXT NOT NULL,
      highlight_text TEXT,
      created_at TEXT,
      FOREIGN KEY (paper_id) REFERENCES papers(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS highlight_notes (
      id INTEGER PRIMARY KEY,
      highlight_id INTEGER NOT NULL,
      note_text TEXT NOT NULL,
      created_at TEXT,
      FOREIGN KEY (highlight_id) REFERENCES paper_highlights(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS highlight_ai_messages (
      id INTEGER PRIMARY KEY,
      highlight_id INTEGER NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT,
      FOREIGN KEY (highlight_id) REFERENCES paper_highlights(id) ON DELETE CASCADE
    );
  `);

  if (!hasColumn(db, "paper_highlights", "highlight_text")) {
    db.exec(`ALTER TABLE paper_highlights ADD COLUMN highlight_text TEXT;`);
  }

  if (!hasColumn(db, "papers", "last_gemini_upload_at")) {
    db.exec(`ALTER TABLE papers ADD COLUMN last_gemini_upload_at TEXT;`);
  }
};

const parseAuthors = (authors: string | null): string[] => {
  if (!authors) return [];
  try {
    const parsed = JSON.parse(authors);
    return Array.isArray(parsed) ? parsed.map(String) : [String(parsed)];
  } catch {
    return authors.split(",").map((value) => value.trim()).filter(Boolean);
  }
};

const serializeAuthors = (authors: string[]): string => {
  return JSON.stringify(authors);
};

const serializeRects = (rects: HighlightRect[]): string => {
  return JSON.stringify(rects);
};

const parseRects = (rects: string): HighlightRect[] => {
  try {
    const parsed = JSON.parse(rects);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const createSqlitePapersRepository = (dbPath: string): PapersRepository => {
  const db = new Database(dbPath);
  ensureSchema(db);

  return {
    async list(query?: PaperSearchQuery): Promise<PaperListItem[]> {
      const search = query?.q?.trim().toLowerCase();
      const sortByLastViewed = query?.sort === "last_viewed";
      const whereClause = search
        ? "WHERE lower(title) LIKE ? OR lower(authors) LIKE ? OR lower(pdf_path) LIKE ?"
        : "";
      const orderBy = sortByLastViewed ? "ORDER BY last_viewed_at DESC" : "";
      const stmt = db.prepare(`
        SELECT id, title, authors, page_count, last_viewed_at
        FROM papers
        ${whereClause}
        ${orderBy}
      `);
      const params = search
        ? [`%${search}%`, `%${search}%`, `%${search}%`]
        : [];
      const rows = stmt.all(...params) as Array<{
        id: number;
        title: string;
        authors: string | null;
        page_count: number | null;
        last_viewed_at: IsoTimestamp | null;
      }>;

      return rows.map((row) => ({
        id: row.id,
        title: row.title,
        authors: parseAuthors(row.authors),
        pageCount: row.page_count ?? undefined,
        lastViewedAt: row.last_viewed_at ?? undefined,
      }));
    },

    async getById(paperId: PaperId): Promise<PaperDetail | null> {
      const stmt = db.prepare(
        `SELECT id, title, authors, page_count, last_viewed_at, pdf_path, gemini_file_id, last_gemini_upload_at FROM papers WHERE id = ?`,
      );
      const row = stmt.get(paperId) as
        | {
            id: number;
            title: string;
            authors: string | null;
            page_count: number | null;
            last_viewed_at: IsoTimestamp | null;
            pdf_path: string;
            gemini_file_id: string | null;
            last_gemini_upload_at: IsoTimestamp | null;
          }
        | undefined;
      if (!row) return null;
      return {
        id: row.id,
        title: row.title,
        authors: parseAuthors(row.authors),
        pageCount: row.page_count ?? undefined,
        lastViewedAt: row.last_viewed_at ?? undefined,
        pdfPath: row.pdf_path,
        geminiFileId: row.gemini_file_id ?? undefined,
        lastGeminiUploadAt: row.last_gemini_upload_at ?? undefined,
      };
    },

    async listPapersForGeminiBackfill(): Promise<PaperDetail[]> {
      const rows = db
        .prepare(
          `SELECT id, title, authors, page_count, last_viewed_at, pdf_path, gemini_file_id, last_gemini_upload_at FROM papers`,
        )
        .all() as Array<{
        id: number;
        title: string;
        authors: string | null;
        page_count: number | null;
        last_viewed_at: IsoTimestamp | null;
        pdf_path: string;
        gemini_file_id: string | null;
        last_gemini_upload_at: IsoTimestamp | null;
      }>;
      return rows.map((row) => ({
        id: row.id,
        title: row.title,
        authors: parseAuthors(row.authors),
        pageCount: row.page_count ?? undefined,
        lastViewedAt: row.last_viewed_at ?? undefined,
        pdfPath: row.pdf_path,
        geminiFileId: row.gemini_file_id ?? undefined,
        lastGeminiUploadAt: row.last_gemini_upload_at ?? undefined,
      }));
    },

    async getReadingPosition(paperId: PaperId): Promise<ReadingPosition | null> {
      const stmt = db.prepare(
        `SELECT paper_id, page_number, scroll_y, updated_at FROM reading_positions WHERE paper_id = ?`,
      );
      const row = stmt.get(paperId) as
        | {
            paper_id: number;
            page_number: number;
            scroll_y: number;
            updated_at: IsoTimestamp | null;
          }
        | undefined;
      if (!row) return null;
      return {
        paperId: row.paper_id,
        pageNumber: row.page_number,
        scrollY: row.scroll_y,
        updatedAt: row.updated_at ?? undefined,
      };
    },

    async updateReadingPosition(position: ReadingPosition): Promise<void> {
      const now = new Date().toISOString();
      const upsert = db.prepare(
        `
        INSERT INTO reading_positions (paper_id, page_number, scroll_y, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(paper_id) DO UPDATE SET
          page_number = excluded.page_number,
          scroll_y = excluded.scroll_y,
          updated_at = excluded.updated_at
        `,
      );
      upsert.run(position.paperId, position.pageNumber, position.scrollY, now);

      const updatePaper = db.prepare(
        `
        UPDATE papers
        SET last_viewed_at = ?, last_page = ?, last_scroll_y = ?
        WHERE id = ?
        `,
      );
      updatePaper.run(now, position.pageNumber, position.scrollY, position.paperId);
    },

    async createPaper(input: CreatePaperInput): Promise<PaperDetail> {
      const now = new Date().toISOString();
      const insert = db.prepare(
        `
        INSERT INTO papers (title, authors, page_count, pdf_path, created_at)
        VALUES (?, ?, ?, ?, ?)
        `,
      );
      const info = insert.run(
        input.title,
        serializeAuthors(input.authors),
        input.pageCount ?? null,
        input.pdfPath,
        now,
      );
      const updateLastViewed = db.prepare(
        `UPDATE papers SET last_viewed_at = ? WHERE id = ?`,
      );
      updateLastViewed.run(now, info.lastInsertRowid);
      return {
        id: Number(info.lastInsertRowid),
        title: input.title,
        authors: input.authors,
        pageCount: input.pageCount,
        lastViewedAt: now,
        pdfPath: input.pdfPath,
      };
    },

    async deletePaper(paperId: PaperId): Promise<boolean> {
      const info = db.prepare(`DELETE FROM papers WHERE id = ?`).run(paperId);
      return info.changes > 0;
    },

    async updateGeminiFileId(
      paperId: PaperId,
      geminiFileId: string,
    ): Promise<void> {
      db.prepare(`UPDATE papers SET gemini_file_id = ? WHERE id = ?`).run(
        geminiFileId,
        paperId,
      );
    },

    async updateGeminiUpload(
      paperId: PaperId,
      geminiFileId: string,
      uploadedAt: IsoTimestamp,
    ): Promise<void> {
      db.prepare(
        `UPDATE papers SET gemini_file_id = ?, last_gemini_upload_at = ? WHERE id = ?`,
      ).run(geminiFileId, uploadedAt, paperId);
    },

    async listHighlights(paperId: PaperId): Promise<PaperHighlight[]> {
      const highlightRows = db
        .prepare(
          `SELECT id, paper_id, page_number, rects_json, highlight_text, created_at FROM paper_highlights WHERE paper_id = ? ORDER BY created_at DESC`,
        )
        .all(paperId) as Array<{
        id: number;
        paper_id: number;
        page_number: number;
        rects_json: string;
        highlight_text: string | null;
        created_at: IsoTimestamp | null;
      }>;

      const highlightIds = highlightRows.map((row) => row.id);
      const notesByHighlight = new Map<number, HighlightNote[]>();

      if (highlightIds.length > 0) {
        const placeholders = highlightIds.map(() => "?").join(",");
        const noteRows = db
          .prepare(
            `SELECT id, highlight_id, note_text, created_at FROM highlight_notes WHERE highlight_id IN (${placeholders}) ORDER BY created_at DESC`,
          )
          .all(...highlightIds) as Array<{
          id: number;
          highlight_id: number;
          note_text: string;
          created_at: IsoTimestamp | null;
        }>;

        for (const row of noteRows) {
          const notes = notesByHighlight.get(row.highlight_id) ?? [];
          notes.push({
            id: row.id,
            highlightId: row.highlight_id,
            noteText: row.note_text,
            createdAt: row.created_at ?? undefined,
          });
          notesByHighlight.set(row.highlight_id, notes);
        }
      }

      return highlightRows.map((row) => ({
        id: row.id,
        paperId: row.paper_id,
        pageNumber: row.page_number,
        rects: parseRects(row.rects_json),
        highlightText: row.highlight_text ?? undefined,
        createdAt: row.created_at ?? undefined,
        notes: notesByHighlight.get(row.id) ?? [],
      }));
    },

    async createHighlight(input: CreateHighlightInput): Promise<PaperHighlight> {
      const now = new Date().toISOString();
      const insertHighlight = db.prepare(
        `
        INSERT INTO paper_highlights (paper_id, page_number, rects_json, highlight_text, created_at)
        VALUES (?, ?, ?, ?, ?)
        `,
      );
      const info = insertHighlight.run(
        input.paperId,
        input.pageNumber,
        serializeRects(input.rects),
        input.highlightText?.trim() || null,
        now,
      );
      const highlightId = Number(info.lastInsertRowid);
      const notes: HighlightNote[] = [];
      if (input.noteText && input.noteText.trim()) {
        const insertNote = db.prepare(
          `
          INSERT INTO highlight_notes (highlight_id, note_text, created_at)
          VALUES (?, ?, ?)
          `,
        );
        const noteInfo = insertNote.run(highlightId, input.noteText.trim(), now);
        notes.push({
          id: Number(noteInfo.lastInsertRowid),
          highlightId,
          noteText: input.noteText.trim(),
          createdAt: now,
        });
      }

      return {
        id: highlightId,
        paperId: input.paperId,
        pageNumber: input.pageNumber,
        rects: input.rects,
        highlightText: input.highlightText?.trim() || undefined,
        createdAt: now,
        notes,
      };
    },

    async addHighlightNote(
      input: AddHighlightNoteInput,
    ): Promise<PaperHighlight | null> {
      const now = new Date().toISOString();
      const insertNote = db.prepare(
        `
        INSERT INTO highlight_notes (highlight_id, note_text, created_at)
        VALUES (?, ?, ?)
        `,
      );
      insertNote.run(input.highlightId, input.noteText, now);

      const highlightRow = db
        .prepare(
          `SELECT id, paper_id, page_number, rects_json, created_at FROM paper_highlights WHERE id = ?`,
        )
        .get(input.highlightId) as
        | {
            id: number;
            paper_id: number;
            page_number: number;
            rects_json: string;
            created_at: IsoTimestamp | null;
          }
        | undefined;
      if (!highlightRow) return null;

      const notes = db
        .prepare(
          `SELECT id, highlight_id, note_text, created_at FROM highlight_notes WHERE highlight_id = ? ORDER BY created_at DESC`,
        )
        .all(input.highlightId) as Array<{
        id: number;
        highlight_id: number;
        note_text: string;
        created_at: IsoTimestamp | null;
      }>;

      return {
        id: highlightRow.id,
        paperId: highlightRow.paper_id,
        pageNumber: highlightRow.page_number,
        rects: parseRects(highlightRow.rects_json),
        createdAt: highlightRow.created_at ?? undefined,
        notes: notes.map((note) => ({
          id: note.id,
          highlightId: note.highlight_id,
          noteText: note.note_text,
          createdAt: note.created_at ?? undefined,
        })),
      };
    },

    async getHighlight(highlightId: number): Promise<PaperHighlight | null> {
      const highlightRow = db
        .prepare(
          `SELECT id, paper_id, page_number, rects_json, highlight_text, created_at FROM paper_highlights WHERE id = ?`,
        )
        .get(highlightId) as
        | {
            id: number;
            paper_id: number;
            page_number: number;
            rects_json: string;
            highlight_text: string | null;
            created_at: IsoTimestamp | null;
          }
        | undefined;
      if (!highlightRow) return null;

      const notes = db
        .prepare(
          `SELECT id, highlight_id, note_text, created_at FROM highlight_notes WHERE highlight_id = ? ORDER BY created_at DESC`,
        )
        .all(highlightId) as Array<{
        id: number;
        highlight_id: number;
        note_text: string;
        created_at: IsoTimestamp | null;
      }>;

      const aiMessages = db
        .prepare(
          `SELECT id, highlight_id, role, content, created_at FROM highlight_ai_messages WHERE highlight_id = ? ORDER BY created_at ASC`,
        )
        .all(highlightId) as Array<{
        id: number;
        highlight_id: number;
        role: HighlightAiMessage["role"];
        content: string;
        created_at: IsoTimestamp | null;
      }>;

      return {
        id: highlightRow.id,
        paperId: highlightRow.paper_id,
        pageNumber: highlightRow.page_number,
        rects: parseRects(highlightRow.rects_json),
        highlightText: highlightRow.highlight_text ?? undefined,
        createdAt: highlightRow.created_at ?? undefined,
        notes: notes.map((note) => ({
          id: note.id,
          highlightId: note.highlight_id,
          noteText: note.note_text,
          createdAt: note.created_at ?? undefined,
        })),
        aiMessages: aiMessages.map((message) => ({
          id: message.id,
          highlightId: message.highlight_id,
          role: message.role,
          content: message.content,
          createdAt: message.created_at ?? undefined,
        })),
      };
    },

    async deleteHighlight(highlightId: number): Promise<boolean> {
      const info = db
        .prepare("DELETE FROM paper_highlights WHERE id = ?")
        .run(highlightId);
      return info.changes > 0;
    },

    async addHighlightAiMessage(
      input: AddHighlightAiMessageInput,
    ): Promise<HighlightAiMessage | null> {
      const now = new Date().toISOString();
      const info = db
        .prepare(
          `INSERT INTO highlight_ai_messages (highlight_id, role, content, created_at)
           VALUES (?, ?, ?, ?)`,
        )
        .run(input.highlightId, input.role, input.content, now);
      if (info.changes === 0) return null;
      return {
        id: Number(info.lastInsertRowid),
        highlightId: input.highlightId,
        role: input.role,
        content: input.content,
        createdAt: now,
      };
    },

    async listHighlightAiMessages(
      highlightId: number,
    ): Promise<HighlightAiMessage[]> {
      const rows = db
        .prepare(
          `SELECT id, highlight_id, role, content, created_at FROM highlight_ai_messages WHERE highlight_id = ? ORDER BY created_at ASC`,
        )
        .all(highlightId) as Array<{
        id: number;
        highlight_id: number;
        role: HighlightAiMessage["role"];
        content: string;
        created_at: IsoTimestamp | null;
      }>;
      return rows.map((row) => ({
        id: row.id,
        highlightId: row.highlight_id,
        role: row.role,
        content: row.content,
        createdAt: row.created_at ?? undefined,
      }));
    },

    async updateHighlightText(highlightId: number, text: string): Promise<void> {
      db.prepare(
        `UPDATE paper_highlights SET highlight_text = ? WHERE id = ?`,
      ).run(text, highlightId);
    },
  };
};
