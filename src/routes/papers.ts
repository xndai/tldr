import { FastifyInstance } from "fastify";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import pdfParse from "pdf-parse";
import { PapersRepository } from "../data/papers-repo.js";
import {
  PaperId,
  PaperSearchQuery,
  ReadingPosition,
} from "../shared/models.js";

const parsePaperId = (value: string): PaperId => Number(value);

const isValidPosition = (position: ReadingPosition): boolean => {
  return (
    Number.isFinite(position.pageNumber) &&
    position.pageNumber >= 1 &&
    Number.isFinite(position.scrollY) &&
    position.scrollY >= 0 &&
    position.scrollY <= 1
  );
};

const parseAuthors = (raw: string | undefined): string[] => {
  if (!raw) return [];
  return raw
    .split(/,|;|and/gi)
    .map((value) => value.trim())
    .filter(Boolean);
};

const extractPaperMetadata = async (buffer: Buffer, pdfPath: string) => {
  const pdf = await pdfParse(buffer);
  const metadata = pdf.metadata?.metadata;
  const metadataTitle =
    (typeof metadata?.get === "function" && metadata.get("dc:title")) ||
    (typeof metadata?.get === "function" && metadata.get("title"));
  const rawTitle =
    pdf.info?.Title?.toString() ||
    (metadataTitle ? metadataTitle.toString() : "") ||
    "";
  const title =
    rawTitle.trim() ||
    pdf.text
      ?.split("\n")
      .map((line) => line.trim())
      .find((line) => line.length > 4) ||
    path.basename(pdfPath, path.extname(pdfPath));

  const metadataAuthor =
    (typeof metadata?.get === "function" && metadata.get("dc:creator")) || "";
  const authors = parseAuthors(
    `${pdf.info?.Author ?? ""} ${metadataAuthor ?? ""}`.trim(),
  );

  return {
    title,
    authors,
    pageCount: pdf.numpages,
  };
};

const isValidRect = (rect: {
  x: number;
  y: number;
  width: number;
  height: number;
}): boolean => {
  return (
    rect &&
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.x >= 0 &&
    rect.y >= 0 &&
    rect.width >= 0 &&
    rect.height >= 0 &&
    rect.x + rect.width <= 1 &&
    rect.y + rect.height <= 1
  );
};

export const registerPapersRoutes = (
  app: FastifyInstance,
  repo: PapersRepository,
  options: { papersRoot: string },
): void => {
  app.get("/api/papers", async (request) => {
    const query = request.query as PaperSearchQuery;
    const items = await repo.list(query);
    return { items };
  });

  app.get("/api/papers/:paperId", async (request, reply) => {
    const { paperId } = request.params as { paperId: string };
    const id = parsePaperId(paperId);
    const paper = await repo.getById(id);
    if (!paper) {
      return reply.code(404).send({ message: "Paper not found" });
    }
    const readingPosition = await repo.getReadingPosition(id);
    return { paper, readingPosition };
  });

  app.put("/api/papers/:paperId/reading-position", async (request, reply) => {
    const { paperId } = request.params as { paperId: string };
    const id = parsePaperId(paperId);
    const body = request.body as { position?: ReadingPosition };
    if (!body.position) {
      return reply.code(400).send({ message: "Missing position" });
    }
    const position = { ...body.position, paperId: id };
    if (!isValidPosition(position)) {
      return reply.code(400).send({ message: "Invalid position" });
    }
    await repo.updateReadingPosition(position);
    return reply.code(204).send();
  });

  app.post("/api/papers", async (request, reply) => {
    const body = request.body as { pdfPath?: string };
    const pdfPath = body.pdfPath?.trim();
    if (!pdfPath) {
      return reply.code(400).send({ message: "Missing pdfPath" });
    }

    const root = path.resolve(options.papersRoot);
    const resolvedPath = path.resolve(root, pdfPath);
    if (!resolvedPath.startsWith(root + path.sep)) {
      return reply.code(400).send({ message: "Invalid pdf path" });
    }

    const stat = await fs.promises.stat(resolvedPath).catch(() => null);
    if (!stat || !stat.isFile()) {
      return reply.code(404).send({ message: "PDF file not found" });
    }

    const buffer = await fs.promises.readFile(resolvedPath);
    const { title, authors, pageCount } = await extractPaperMetadata(
      buffer,
      pdfPath,
    );
    const paper = await repo.createPaper({
      title,
      authors,
      pageCount,
      pdfPath,
    });
    return reply.code(201).send({ paper });
  });

  app.post("/api/papers/import", async (request, reply) => {
    const body = request.body as { url?: string };
    const urlText = body.url?.trim();
    if (!urlText) {
      return reply.code(400).send({ message: "Missing url" });
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(urlText);
    } catch {
      return reply.code(400).send({ message: "Invalid url" });
    }

    if (!["http:", "https:"].includes(parsedUrl.protocol)) {
      return reply.code(400).send({ message: "Unsupported url protocol" });
    }

    const root = path.resolve(options.papersRoot);
    const baseName = path.basename(parsedUrl.pathname) || "document.pdf";
    const withExt = baseName.toLowerCase().endsWith(".pdf")
      ? baseName
      : `${baseName}.pdf`;
    let targetName = withExt;
    let targetPath = path.resolve(root, targetName);
    if (fs.existsSync(targetPath)) {
      const stem = path.basename(withExt, path.extname(withExt));
      const suffix = Date.now().toString();
      targetName = `${stem}-${suffix}.pdf`;
      targetPath = path.resolve(root, targetName);
    }
    if (!targetPath.startsWith(root + path.sep)) {
      return reply.code(400).send({ message: "Invalid storage path" });
    }

    const response = await fetch(parsedUrl.toString());
    if (!response.ok || !response.body) {
      return reply
        .code(400)
        .send({ message: `Failed to download (${response.status})` });
    }

    await fs.promises.mkdir(root, { recursive: true });
    const nodeStream = Readable.fromWeb(
      response.body as unknown as import("stream/web").ReadableStream,
    );
    const fileStream = fs.createWriteStream(targetPath);
    await pipeline(nodeStream, fileStream);

    const buffer = await fs.promises.readFile(targetPath);
    const { title, authors, pageCount } = await extractPaperMetadata(
      buffer,
      targetName,
    );

    const paper = await repo.createPaper({
      title,
      authors,
      pageCount,
      pdfPath: targetName,
    });

    return reply.code(201).send({ paper });
  });

  app.get("/api/papers/:paperId/highlights", async (request, reply) => {
    const { paperId } = request.params as { paperId: string };
    const id = parsePaperId(paperId);
    const items = await repo.listHighlights(id);
    return reply.send({ items });
  });

  app.post("/api/papers/:paperId/highlights", async (request, reply) => {
    const { paperId } = request.params as { paperId: string };
    const id = parsePaperId(paperId);
    const body = request.body as {
      pageNumber?: number;
      rects?: Array<{ x: number; y: number; width: number; height: number }>;
      noteText?: string;
    };
    if (!body?.pageNumber || body.pageNumber < 1) {
      return reply.code(400).send({ message: "Invalid pageNumber" });
    }
    if (!body.rects?.length || !body.rects.every(isValidRect)) {
      return reply.code(400).send({ message: "Invalid rects" });
    }

    const highlight = await repo.createHighlight({
      paperId: id,
      pageNumber: body.pageNumber,
      rects: body.rects,
      noteText: body.noteText?.trim(),
    });
    return reply.code(201).send({ highlight });
  });

  app.post("/api/highlights/:highlightId/notes", async (request, reply) => {
    const { highlightId } = request.params as { highlightId: string };
    const body = request.body as { noteText?: string };
    const id = Number(highlightId);
    if (!Number.isFinite(id)) {
      return reply.code(400).send({ message: "Invalid highlightId" });
    }
    if (!body?.noteText?.trim()) {
      return reply.code(400).send({ message: "Missing noteText" });
    }

    const highlight = await repo.addHighlightNote({
      highlightId: id,
      noteText: body.noteText.trim(),
    });
    if (!highlight) {
      return reply.code(404).send({ message: "Highlight not found" });
    }
    return reply.code(201).send({ highlight });
  });

  app.get("/api/highlights/:highlightId", async (request, reply) => {
    const { highlightId } = request.params as { highlightId: string };
    const id = Number(highlightId);
    if (!Number.isFinite(id)) {
      return reply.code(400).send({ message: "Invalid highlightId" });
    }
    const highlight = await repo.getHighlight(id);
    if (!highlight) {
      return reply.code(404).send({ message: "Highlight not found" });
    }
    return reply.send({ highlight });
  });

  app.delete("/api/highlights/:highlightId", async (request, reply) => {
    const { highlightId } = request.params as { highlightId: string };
    const id = Number(highlightId);
    if (!Number.isFinite(id)) {
      return reply.code(400).send({ message: "Invalid highlightId" });
    }
    const deleted = await repo.deleteHighlight(id);
    if (!deleted) {
      return reply.code(404).send({ message: "Highlight not found" });
    }
    return reply.send({ deleted: true });
  });

  app.get("/api/papers/:paperId/file", async (request, reply) => {
    const { paperId } = request.params as { paperId: string };
    const id = parsePaperId(paperId);
    const paper = await repo.getById(id);
    if (!paper) {
      return reply.code(404).send({ message: "Paper not found" });
    }

    const root = path.resolve(options.papersRoot);
    const resolvedPath = path.resolve(root, paper.pdfPath);
    if (!resolvedPath.startsWith(root + path.sep)) {
      return reply.code(400).send({ message: "Invalid pdf path" });
    }

    const stat = await fs.promises.stat(resolvedPath).catch(() => null);
    if (!stat || !stat.isFile()) {
      return reply.code(404).send({ message: "PDF file not found" });
    }

    const range = request.headers.range;
    if (range) {
      const match = /bytes=(\d+)-(\d+)?/.exec(range);
      if (!match) {
        return reply.code(416).send();
      }
      const start = Number(match[1]);
      let end = match[2] ? Number(match[2]) : stat.size - 1;
      if (start >= stat.size) {
        return reply.code(416).send();
      }
      if (!Number.isFinite(end) || end >= stat.size) {
        end = stat.size - 1;
      }
      if (start > end) {
        return reply.code(416).send();
      }
      reply
        .code(206)
        .header("Content-Range", `bytes ${start}-${end}/${stat.size}`)
        .header("Accept-Ranges", "bytes")
        .header("Content-Length", end - start + 1)
        .header("Cache-Control", "public, max-age=31536000, immutable")
        .type("application/pdf");
      return reply.send(fs.createReadStream(resolvedPath, { start, end }));
    }

    reply
      .header("Content-Length", stat.size)
      .header("Accept-Ranges", "bytes")
      .header("Cache-Control", "public, max-age=31536000, immutable")
      .type("application/pdf");
    return reply.send(fs.createReadStream(resolvedPath));
  });
};
