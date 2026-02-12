export type PaperId = number;

export type IsoTimestamp = string; // ISO-8601 UTC string, e.g. 2024-01-15T10:23:54Z

export interface Paper {
  id: PaperId;
  title: string;
  authors: string[];
  pageCount?: number;
  pdfPath: string; // service-root-relative path
  lastViewedAt?: IsoTimestamp;
  createdAt?: IsoTimestamp;
}

export interface ReadingPosition {
  paperId: PaperId;
  pageNumber: number; // 1-based
  scrollY: number; // normalized 0..1 within the page
  updatedAt?: IsoTimestamp;
}

export interface PaperListItem {
  id: PaperId;
  title: string;
  authors: string[];
  pageCount?: number;
  lastViewedAt?: IsoTimestamp;
}

export interface PaperDetail extends PaperListItem {
  pdfPath: string;
  geminiFileId?: string;
  lastGeminiUploadAt?: IsoTimestamp;
}

export interface PaperSearchQuery {
  q?: string;
  sort?: "last_viewed";
}

export interface HighlightRect {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  width: number; // normalized 0..1
  height: number; // normalized 0..1
}

export interface HighlightNote {
  id: number;
  highlightId: number;
  noteText: string;
  createdAt?: IsoTimestamp;
}

export type AiMessageRole = "user" | "assistant";

export interface HighlightAiMessage {
  id: number;
  highlightId: number;
  role: AiMessageRole;
  content: string;
  createdAt?: IsoTimestamp;
}

export interface PaperHighlight {
  id: number;
  paperId: PaperId;
  pageNumber: number;
  rects: HighlightRect[];
  highlightText?: string;
  createdAt?: IsoTimestamp;
  notes: HighlightNote[];
  aiMessages?: HighlightAiMessage[];
}
