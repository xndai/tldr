import {
  IsoTimestamp,
  PaperDetail,
  PaperId,
  PaperListItem,
  PaperSearchQuery,
  ReadingPosition,
} from "../shared/models.js";

export interface PapersRepository {
  list(query?: PaperSearchQuery): Promise<PaperListItem[]>;
  getById(paperId: PaperId): Promise<PaperDetail | null>;
  getReadingPosition(paperId: PaperId): Promise<ReadingPosition | null>;
  updateReadingPosition(position: ReadingPosition): Promise<void>;
  createPaper(input: CreatePaperInput): Promise<PaperDetail>;
}

export interface CreatePaperInput {
  title: string;
  authors: string[];
  pageCount?: number;
  pdfPath: string;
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
      };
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
      const record: PaperRecord = {
        id,
        title: input.title,
        authors: input.authors,
        pageCount: input.pageCount,
        pdfPath: input.pdfPath,
        lastViewedAt: undefined,
      };
      papers.set(id, record);
      return {
        id,
        title: record.title,
        authors: record.authors,
        pageCount: record.pageCount,
        lastViewedAt: record.lastViewedAt,
        pdfPath: record.pdfPath,
      };
    },
  };
};
