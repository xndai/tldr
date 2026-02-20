import {
  PaperDetail,
  PaperListItem,
  PaperSearchQuery,
  PaperId,
  ReadingPosition,
  PaperHighlight,
  HighlightRect,
  HighlightAiMessage,
} from "../shared/models.js";

export interface ListPapersResponse {
  items: PaperListItem[];
}

export interface GetPaperResponse {
  paper: PaperDetail;
  readingPosition?: ReadingPosition;
}

export interface UpdateReadingPositionRequest {
  position: ReadingPosition;
}

export interface CreatePaperRequest {
  pdfPath: string;
}

export interface CreatePaperResponse {
  paper: PaperDetail;
}

export interface DeletePaperResponse {
  deleted: boolean;
}

export interface CreateHighlightRequest {
  pageNumber: number;
  rects: HighlightRect[];
  noteText?: string;
}

export interface CreateHighlightResponse {
  highlight: PaperHighlight;
}

export interface AddHighlightNoteRequest {
  noteText: string;
}

export interface AddHighlightNoteResponse {
  highlight: PaperHighlight;
}

export interface ListHighlightsResponse {
  items: PaperHighlight[];
}

export interface GetHighlightResponse {
  highlight: PaperHighlight;
}

export interface DeleteHighlightResponse {
  deleted: boolean;
}

export interface AskHighlightAiRequest {
  question: string;
  highlightText?: string;
}

export interface AskHighlightAiResponse {
  messages: HighlightAiMessage[];
}

export interface PapersService {
  listPapers(query?: PaperSearchQuery): Promise<ListPapersResponse>;
  getPaper(paperId: PaperId): Promise<GetPaperResponse>;
  createPaper(request: CreatePaperRequest): Promise<CreatePaperResponse>;
  deletePaper(paperId: PaperId): Promise<DeletePaperResponse>;
  listHighlights(paperId: PaperId): Promise<ListHighlightsResponse>;
  createHighlight(
    paperId: PaperId,
    request: CreateHighlightRequest,
  ): Promise<CreateHighlightResponse>;
  getHighlight(highlightId: number): Promise<GetHighlightResponse>;
  deleteHighlight(highlightId: number): Promise<DeleteHighlightResponse>;
  addHighlightNote(
    highlightId: number,
    request: AddHighlightNoteRequest,
  ): Promise<AddHighlightNoteResponse>;
  askHighlightAi(
    highlightId: number,
    request: AskHighlightAiRequest,
  ): Promise<AskHighlightAiResponse>;
  updateReadingPosition(
    paperId: PaperId,
    request: UpdateReadingPositionRequest,
  ): Promise<void>;
}

// REST shape (for docs/clients)
export const PapersApiRoutes = {
  list: "GET /api/papers?q=...",
  detail: "GET /api/papers/:paperId",
  file: "GET /api/papers/:paperId/file",
  create: "POST /api/papers",
  delete: "DELETE /api/papers/:paperId",
  listHighlights: "GET /api/papers/:paperId/highlights",
  createHighlight: "POST /api/papers/:paperId/highlights",
  getHighlight: "GET /api/highlights/:highlightId",
  deleteHighlight: "DELETE /api/highlights/:highlightId",
  addHighlightNote: "POST /api/highlights/:highlightId/notes",
  askHighlightAi: "POST /api/highlights/:highlightId/ask-ai",
  updateReadingPosition: "PUT /api/papers/:paperId/reading-position",
} as const;
