import {
  IsoTimestamp,
  PaperHighlight,
  PaperDetail,
  PaperId,
  PaperListItem,
  PaperSearchQuery,
  ReadingPosition,
  HighlightRect,
  HighlightAiMessage,
} from "../shared/models.js";

export interface PapersRepository {
  list(query?: PaperSearchQuery): Promise<PaperListItem[]>;
  getById(paperId: PaperId): Promise<PaperDetail | null>;
  listPapersForGeminiBackfill(): Promise<PaperDetail[]>;
  getReadingPosition(paperId: PaperId): Promise<ReadingPosition | null>;
  updateReadingPosition(position: ReadingPosition): Promise<void>;
  createPaper(input: CreatePaperInput): Promise<PaperDetail>;
  deletePaper(paperId: PaperId): Promise<boolean>;
  listHighlights(paperId: PaperId): Promise<PaperHighlight[]>;
  createHighlight(input: CreateHighlightInput): Promise<PaperHighlight>;
  addHighlightNote(input: AddHighlightNoteInput): Promise<PaperHighlight | null>;
  addHighlightAiMessage(
    input: AddHighlightAiMessageInput,
  ): Promise<HighlightAiMessage | null>;
  listHighlightAiMessages(highlightId: number): Promise<HighlightAiMessage[]>;
  updateHighlightText(highlightId: number, text: string): Promise<void>;
  updateGeminiFileId(paperId: PaperId, geminiFileId: string): Promise<void>;
  updateGeminiUpload(
    paperId: PaperId,
    geminiFileId: string,
    uploadedAt: IsoTimestamp,
  ): Promise<void>;
  getHighlight(highlightId: number): Promise<PaperHighlight | null>;
  deleteHighlight(highlightId: number): Promise<boolean>;
}

export interface CreatePaperInput {
  title: string;
  authors: string[];
  pageCount?: number;
  pdfPath: string;
}

export interface CreateHighlightInput {
  paperId: PaperId;
  pageNumber: number;
  rects: HighlightRect[];
  noteText?: string;
  highlightText?: string;
}

export interface AddHighlightNoteInput {
  highlightId: number;
  noteText: string;
}

export interface AddHighlightAiMessageInput {
  highlightId: number;
  role: HighlightAiMessage["role"];
  content: string;
}

interface PaperRecord extends PaperDetail {
  lastViewedAt?: IsoTimestamp;
}

interface ReadingPositionRecord extends ReadingPosition {
  updatedAt?: IsoTimestamp;
}

const nowIso = (): IsoTimestamp => new Date().toISOString();

export const createInMemoryPapersRepository = (): PapersRepository => {
  const papers = new Map<PaperId, PaperRecord>([
    [
      1,
      {
        id: 1,
        title: "Example Paper",
        authors: ["Ada Lovelace"],
        pageCount: 12,
        pdfPath: "data/papers/example.pdf",
        lastViewedAt: nowIso(),
      },
    ],
  ]);
  let nextId = 2;

  const positions = new Map<PaperId, ReadingPositionRecord>();
  const highlights = new Map<number, PaperHighlight>();
  let nextHighlightId = 1;
  let nextNoteId = 1;
  let nextAiMessageId = 1;

  return {
    async list(query?: PaperSearchQuery): Promise<PaperListItem[]> {
      const search = query?.q?.trim().toLowerCase();
      const items = Array.from(papers.values())
        .filter((paper) => {
          if (!search) return true;
          const inTitle = paper.title.toLowerCase().includes(search);
          const inAuthors = paper.authors.join(" ").toLowerCase().includes(search);
          const inFile = paper.pdfPath.toLowerCase().includes(search);
          return inTitle || inAuthors || inFile;
        })
        .map((paper) => ({
          id: paper.id,
          title: paper.title,
          authors: paper.authors,
          pageCount: paper.pageCount,
          lastViewedAt: paper.lastViewedAt,
        }))
        .sort((a, b) => {
          if (query?.sort !== "last_viewed") return 0;
          const aTime = a.lastViewedAt ? Date.parse(a.lastViewedAt) : 0;
          const bTime = b.lastViewedAt ? Date.parse(b.lastViewedAt) : 0;
          return bTime - aTime;
        });

      return items;
    },

    async getById(paperId: PaperId): Promise<PaperDetail | null> {
      const paper = papers.get(paperId);
      if (!paper) return null;
      return {
        id: paper.id,
        title: paper.title,
        authors: paper.authors,
        pageCount: paper.pageCount,
        lastViewedAt: paper.lastViewedAt,
        pdfPath: paper.pdfPath,
        geminiFileId: paper.geminiFileId,
        lastGeminiUploadAt: paper.lastGeminiUploadAt,
      };
    },

    async listPapersForGeminiBackfill(): Promise<PaperDetail[]> {
      return Array.from(papers.values()).map((paper) => ({
        id: paper.id,
        title: paper.title,
        authors: paper.authors,
        pageCount: paper.pageCount,
        lastViewedAt: paper.lastViewedAt,
        pdfPath: paper.pdfPath,
        geminiFileId: paper.geminiFileId,
        lastGeminiUploadAt: paper.lastGeminiUploadAt,
      }));
    },

    async getReadingPosition(paperId: PaperId): Promise<ReadingPosition | null> {
      return positions.get(paperId) ?? null;
    },

    async updateReadingPosition(position: ReadingPosition): Promise<void> {
      positions.set(position.paperId, { ...position, updatedAt: nowIso() });
      const paper = papers.get(position.paperId);
      if (paper) {
        paper.lastViewedAt = nowIso();
        papers.set(position.paperId, paper);
      }
    },

    async createPaper(input: CreatePaperInput): Promise<PaperDetail> {
      const id = nextId++;
      const now = nowIso();
      const record: PaperRecord = {
        id,
        title: input.title,
        authors: input.authors,
        pageCount: input.pageCount,
        pdfPath: input.pdfPath,
        lastViewedAt: now,
      };
      papers.set(id, record);
      return {
        id,
        title: record.title,
        authors: record.authors,
        pageCount: record.pageCount,
        lastViewedAt: record.lastViewedAt,
        pdfPath: record.pdfPath,
        geminiFileId: record.geminiFileId,
        lastGeminiUploadAt: record.lastGeminiUploadAt,
      };
    },

    async deletePaper(paperId: PaperId): Promise<boolean> {
      const exists = papers.has(paperId);
      if (!exists) return false;
      papers.delete(paperId);
      positions.delete(paperId);
      for (const [highlightId, highlight] of highlights.entries()) {
        if (highlight.paperId === paperId) {
          highlights.delete(highlightId);
        }
      }
      return true;
    },

    async updateGeminiFileId(paperId: PaperId, geminiFileId: string): Promise<void> {
      const paper = papers.get(paperId);
      if (!paper) return;
      paper.geminiFileId = geminiFileId;
      papers.set(paperId, paper);
    },

    async updateGeminiUpload(
      paperId: PaperId,
      geminiFileId: string,
      uploadedAt: IsoTimestamp,
    ): Promise<void> {
      const paper = papers.get(paperId);
      if (!paper) return;
      paper.geminiFileId = geminiFileId;
      paper.lastGeminiUploadAt = uploadedAt;
      papers.set(paperId, paper);
    },

    async listHighlights(paperId: PaperId): Promise<PaperHighlight[]> {
      return Array.from(highlights.values())
        .filter((highlight) => highlight.paperId === paperId)
        .map((highlight) => ({
          ...highlight,
          notes: [...highlight.notes].sort((a, b) => {
            const aTime = a.createdAt ? Date.parse(a.createdAt) : 0;
            const bTime = b.createdAt ? Date.parse(b.createdAt) : 0;
            return bTime - aTime;
          }),
          aiMessages: [...(highlight.aiMessages ?? [])].sort((a, b) => {
            const aTime = a.createdAt ? Date.parse(a.createdAt) : 0;
            const bTime = b.createdAt ? Date.parse(b.createdAt) : 0;
            return aTime - bTime;
          }),
        }));
    },

    async createHighlight(input: CreateHighlightInput): Promise<PaperHighlight> {
      const now = nowIso();
      const highlightId = nextHighlightId++;
      const notes = [];
      if (input.noteText && input.noteText.trim()) {
        notes.push({
          id: nextNoteId++,
          highlightId,
          noteText: input.noteText.trim(),
          createdAt: now,
        });
      }
      const highlight: PaperHighlight = {
        id: highlightId,
        paperId: input.paperId,
        pageNumber: input.pageNumber,
        rects: input.rects,
        highlightText: input.highlightText?.trim() || undefined,
        createdAt: now,
        notes,
        aiMessages: [],
      };
      highlights.set(highlightId, highlight);
      return highlight;
    },

    async addHighlightNote(
      input: AddHighlightNoteInput,
    ): Promise<PaperHighlight | null> {
      const highlight = highlights.get(input.highlightId);
      if (!highlight) return null;
      const now = nowIso();
      const note = {
        id: nextNoteId++,
        highlightId: highlight.id,
        noteText: input.noteText,
        createdAt: now,
      };
      highlight.notes = [note, ...highlight.notes];
      highlights.set(highlight.id, highlight);
      return highlight;
    },

    async getHighlight(highlightId: number): Promise<PaperHighlight | null> {
      const highlight = highlights.get(highlightId);
      if (!highlight) return null;
      return {
        ...highlight,
        notes: [...highlight.notes].sort((a, b) => {
          const aTime = a.createdAt ? Date.parse(a.createdAt) : 0;
          const bTime = b.createdAt ? Date.parse(b.createdAt) : 0;
          return bTime - aTime;
        }),
        aiMessages: [...(highlight.aiMessages ?? [])].sort((a, b) => {
          const aTime = a.createdAt ? Date.parse(a.createdAt) : 0;
          const bTime = b.createdAt ? Date.parse(b.createdAt) : 0;
          return aTime - bTime;
        }),
      };
    },

    async addHighlightAiMessage(
      input: AddHighlightAiMessageInput,
    ): Promise<HighlightAiMessage | null> {
      const highlight = highlights.get(input.highlightId);
      if (!highlight) return null;
      const now = nowIso();
      const message: HighlightAiMessage = {
        id: nextAiMessageId++,
        highlightId: input.highlightId,
        role: input.role,
        content: input.content,
        createdAt: now,
      };
      highlight.aiMessages = [...(highlight.aiMessages ?? []), message];
      highlights.set(highlight.id, highlight);
      return message;
    },

    async listHighlightAiMessages(
      highlightId: number,
    ): Promise<HighlightAiMessage[]> {
      const highlight = highlights.get(highlightId);
      if (!highlight?.aiMessages) return [];
      return [...highlight.aiMessages].sort((a, b) => {
        const aTime = a.createdAt ? Date.parse(a.createdAt) : 0;
        const bTime = b.createdAt ? Date.parse(b.createdAt) : 0;
        return aTime - bTime;
      });
    },

    async updateHighlightText(highlightId: number, text: string): Promise<void> {
      const highlight = highlights.get(highlightId);
      if (!highlight) return;
      highlight.highlightText = text;
      highlights.set(highlight.id, highlight);
    },

    async deleteHighlight(highlightId: number): Promise<boolean> {
      return highlights.delete(highlightId);
    },
  };
};
