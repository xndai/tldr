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
}

export interface PaperSearchQuery {
  q?: string;
  sort?: "last_viewed";
}
