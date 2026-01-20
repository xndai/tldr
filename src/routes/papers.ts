import { FastifyInstance } from "fastify";
import fs from "node:fs";
import path from "node:path";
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
    const pdf = await pdfParse(buffer);
    const title = pdf.info?.Title?.toString().trim() || path.basename(pdfPath);
    const authors = parseAuthors(pdf.info?.Author?.toString());
    const paper = await repo.createPaper({
      title,
      authors,
      pageCount: pdf.numpages,
      pdfPath,
    });
    return reply.code(201).send({ paper });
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
      const match = /bytes=(\\d+)-(\\d+)?/.exec(range);
      if (!match) {
        return reply.code(416).send();
      }
      const start = Number(match[1]);
      const end = match[2] ? Number(match[2]) : stat.size - 1;
      if (start >= stat.size || end >= stat.size || start > end) {
        return reply.code(416).send();
      }
      reply
        .code(206)
        .header("Content-Range", `bytes ${start}-${end}/${stat.size}`)
        .header("Accept-Ranges", "bytes")
        .header("Content-Length", end - start + 1)
        .type("application/pdf");
      return reply.send(fs.createReadStream(resolvedPath, { start, end }));
    }

    reply
      .header("Content-Length", stat.size)
      .type("application/pdf");
    return reply.send(fs.createReadStream(resolvedPath));
  });
};
