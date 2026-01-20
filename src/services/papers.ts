import {
  PaperDetail,
  PaperListItem,
  PaperSearchQuery,
  PaperId,
  ReadingPosition,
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

export interface PapersService {
  listPapers(query?: PaperSearchQuery): Promise<ListPapersResponse>;
  getPaper(paperId: PaperId): Promise<GetPaperResponse>;
  createPaper(request: CreatePaperRequest): Promise<CreatePaperResponse>;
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
  updateReadingPosition: "PUT /api/papers/:paperId/reading-position",
} as const;
