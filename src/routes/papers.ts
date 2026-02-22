import { FastifyInstance } from "fastify";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { PapersRepository } from "../data/papers-repo.js";
import { uploadPdfToGemini } from "../services/gemini.js";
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

const cleanAuthorToken = (value: string): string => {
  return value
    .replace(/[\u2020\u2021\*†‡§]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
};

const normalizeAuthorName = (value: string): string => {
  const cleaned = cleanAuthorToken(value);
  if (!cleaned) return "";
  if (cleaned.includes(",")) {
    const [last, first] = cleaned.split(",", 2).map((part) => part.trim());
    if (first && last) {
      return `${first} ${last}`.trim();
    }
  }
  return cleaned;
};

const parseAuthors = (raw: string | undefined): string[] => {
  if (!raw) return [];
  return raw
    .split(/\s+and\s+|;/gi)
    .map((value) => normalizeAuthorName(value))
    .filter((value) => value.length > 0);
};

const parseFallbackAuthors = (raw: string | undefined): string[] => {
  if (!raw) return [];
  const normalized = raw
    .replace(/\s+and\s+/gi, ", ")
    .replace(/\s+/g, " ")
    .trim();
  const commaSeparated = normalized
    .split(/\s*,\s*/)
    .map((value) => normalizeAuthorName(value))
    .filter((value) => value.length > 0);
  if (commaSeparated.length > 1) {
    return commaSeparated;
  }

  // Fallback for lines where separators are lost during PDF text extraction.
  const nameLikeParts = normalized.match(/[A-Z][A-Za-z'`-]+(?:\s+[A-Z][A-Za-z'`-]+){1,2}/g);
  if (nameLikeParts && nameLikeParts.length > 1) {
    return nameLikeParts
      .map((value) => normalizeAuthorName(value))
      .filter((value) => value.length > 0);
  }

  return commaSeparated;
};

const isAuthorLine = (line: string): boolean => {
  const normalized = line.toLowerCase();
  if (normalized.includes("abstract") || normalized.includes("keywords")) {
    return false;
  }
  return /,| and | et al\./i.test(line);
};

const cleanTitleLine = (line: string): string => {
  return line
    .replace(/[\u2020\u2021\u2217\*†‡§]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
};

const cleanTitleFinal = (title: string): string => {
  return title
    .replace(/[\u2020\u2021\u2217\*†‡§\s]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
};

const geminiModelDefault = "gemini-2.5-flash";

const extractBibtexField = (text: string, field: string): string => {
  const regex = new RegExp(`${field}\\s*=\\s*([\\{\\"\\\"])`, "i");
  const match = regex.exec(text);
  if (!match) return "";
  const start = match.index + match[0].length - 1;
  const opener = text[start];
  if (opener === "\"") {
    let i = start + 1;
    let value = "";
    while (i < text.length) {
      const ch = text[i];
      if (ch === "\"" && text[i - 1] !== "\\") break;
      value += ch;
      i += 1;
    }
    return value.trim();
  }
  if (opener === "{") {
    let i = start + 1;
    let depth = 1;
    let value = "";
    while (i < text.length && depth > 0) {
      const ch = text[i];
      if (ch === "{") depth += 1;
      if (ch === "}") depth -= 1;
      if (depth > 0) value += ch;
      i += 1;
    }
    return value.trim();
  }
  return "";
};

const extractWithGrobid = async (
  buffer: Buffer,
): Promise<{ title: string; authors: string[] } | null> => {
  const grobidUrl = process.env.GROBID_URL;
  if (!grobidUrl) {
    console.info("[tldr][metadata] grobid disabled: GROBID_URL is not set");
    return null;
  }
  console.info(
    "[tldr][metadata] grobid request start",
    JSON.stringify({ url: grobidUrl, bytes: buffer.length }),
  );
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const form = new FormData();
    const blob = new Blob([new Uint8Array(buffer)], {
      type: "application/pdf",
    });
    form.append("input", blob, "document.pdf");
    const response = await fetch(`${grobidUrl}/api/processHeaderDocument`, {
      method: "POST",
      body: form,
      signal: controller.signal,
    });
    if (!response.ok) {
      console.warn(
        "[tldr][metadata] grobid request failed",
        JSON.stringify({ status: response.status }),
      );
      return null;
    }
    const text = await response.text();
    const title = cleanTitleFinal(extractBibtexField(text, "title"));
    const authorText = extractBibtexField(text, "author");
    const authors = authorText ? parseAuthors(authorText) : [];
    if (!title && authors.length === 0) {
      console.info("[tldr][metadata] grobid response had no usable title/authors");
      return null;
    }
    console.info(
      "[tldr][metadata] grobid metadata extracted",
      JSON.stringify({
        hasTitle: Boolean(title),
        authorCount: authors.length,
      }),
    );
    return { title, authors };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(
      "[tldr][metadata] grobid request error",
      JSON.stringify({ message }),
    );
    return null;
  } finally {
    clearTimeout(timeout);
  }
};

const extractPaperMetadata = async (buffer: Buffer, pdfPath: string) => {
  const grobid = await extractWithGrobid(buffer);
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    worker: null as unknown as pdfjsLib.PDFWorker,
  });
  const pdf = await loadingTask.promise;
  const { info, metadata } = await pdf.getMetadata();
  const infoAny = info as Record<string, unknown>;

  const metaTitle =
    (metadata && typeof metadata.get === "function" && metadata.get("dc:title")) ||
    (metadata && typeof metadata.get === "function" && metadata.get("title")) ||
    (infoAny?.Title as string | undefined) ||
    "";
  const metaAuthor =
    (metadata && typeof metadata.get === "function" && metadata.get("dc:creator")) ||
    (metadata && typeof metadata.get === "function" && metadata.get("author")) ||
    (infoAny?.Author as string | undefined) ||
    "";

  let title = metaTitle.toString().trim();
  let authors = parseAuthors(metaAuthor.toString());

  const firstPage = await pdf.getPage(1);
  const textContent = await firstPage.getTextContent();
  const lines = new Map<
    number,
    { items: Array<{ x: number; str: string }>; maxFont: number }
  >();

  textContent.items.forEach((item: any) => {
    if (!item.str) return;
    const y = Math.round(item.transform[5]);
    const x = item.transform[4];
    const fontSize = Math.hypot(item.transform[0], item.transform[1]);
    if (!lines.has(y)) lines.set(y, { items: [], maxFont: 0 });
    const line = lines.get(y);
    if (!line) return;
    line.items.push({ x, str: item.str });
    line.maxFont = Math.max(line.maxFont, fontSize);
  });

  const sortedLines = Array.from(lines.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([, line]) => ({
      text: line.items
        .sort((a, b) => a.x - b.x)
        .map((item) => item.str)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim(),
      fontSize: line.maxFont,
    }))
    .filter((line) => line.text.length > 0);

  const maxFont = sortedLines.reduce(
    (acc, line) => Math.max(acc, line.fontSize),
    0,
  );

  const titleLines: string[] = [];
  let titleFont = maxFont;
  for (const line of sortedLines) {
    if (line.text.length <= 4) continue;
    if (line.text.toLowerCase().includes("abstract")) break;
    if (titleLines.length === 0) {
      if (line.fontSize < maxFont * 0.85) continue;
      titleFont = line.fontSize;
    } else if (line.fontSize < titleFont * 0.8) {
      break;
    }
    const cleaned = cleanTitleLine(line.text);
    if (!cleaned) continue;
    const nextLength = titleLines.join(" ").length + cleaned.length + 1;
    if (titleLines.length >= 3 || nextLength > 160) break;
    titleLines.push(cleaned);
  }

  const fallbackTitle =
    (titleLines.length ? titleLines.join(" ") : null) ||
    sortedLines
      .map((line) => cleanTitleLine(line.text))
      .find((line) => line.length > 4) ||
    path.basename(pdfPath, path.extname(pdfPath));

  if (!title) {
    title = fallbackTitle;
  }

  title = cleanTitleFinal(title);

  if (authors.length === 0) {
    const startIndex = Math.max(0, titleLines.length);
    const window = sortedLines.slice(startIndex, startIndex + 6);
    const candidateIndex = window.findIndex(
      (line) => line.text.length <= 120 && isAuthorLine(line.text),
    );
    if (candidateIndex >= 0) {
      let authorLine = window[candidateIndex].text;
      const nextLine = window[candidateIndex + 1]?.text;
      if (nextLine && isAuthorLine(nextLine) && authorLine.length < 80) {
        authorLine = `${authorLine} ${nextLine}`;
      }
      authors = parseFallbackAuthors(authorLine);
    }
  }

  if (grobid) {
    if (grobid.title) {
      title = grobid.title;
    }
    if (grobid.authors.length > 0) {
      authors = grobid.authors;
    }
  }

  return {
    title,
    authors,
    pageCount: pdf.numPages,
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

const buildGeminiPrompt = (input: {
  paperTitle: string;
  paperAuthors: string[];
  pdfPath: string;
  pageNumber: number;
  highlightText: string;
  question: string;
}): string => {
  const authors =
    input.paperAuthors.length > 0 ? input.paperAuthors.join(", ") : "Unknown";
  const highlightSection = input.highlightText
    ? `Highlighted text:\n${input.highlightText}`
    : "Highlighted text: (not available)";
  return `Paper title: ${input.paperTitle}
Authors: ${authors}
PDF path: ${input.pdfPath}
Page number: ${input.pageNumber}
${highlightSection}

Question: ${input.question}`;
};

const buildGeminiSystemInstruction = (): string =>
  "You are a precise research assistant. Answer using plain sentences and short paragraphs only. Do not use markdown, bullet points, numbered lists, bold, italics, or special formatting. Use the provided PDF and highlighted text as primary sources. If the paper does not define a term, you may use common background knowledge and clearly label it as general knowledge. If you cannot answer, say so plainly.";

const createPaperWithGemini = async (input: {
  repo: PapersRepository;
  buffer: Buffer;
  pdfPath: string;
  title: string;
  authors: string[];
  pageCount?: number;
  log: FastifyInstance["log"];
}) => {
  const paper = await input.repo.createPaper({
    title: input.title,
    authors: input.authors,
    pageCount: input.pageCount,
    pdfPath: input.pdfPath,
  });

  if (process.env.GEMINI_API_KEY) {
    try {
      const geminiFileId = await uploadPdfToGemini(input.buffer, input.pdfPath);
      await input.repo.updateGeminiUpload(
        paper.id,
        geminiFileId,
        new Date().toISOString(),
      );
      paper.geminiFileId = geminiFileId;
    } catch (error) {
      input.log.error(
        { err: error, paperId: paper.id },
        "Gemini upload failed during import",
      );
    }
  }

  return paper;
};

const askGemini = async (input: {
  fileId: string;
  prompt: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
}): Promise<string> => {
  const geminiApiKey = process.env.GEMINI_API_KEY;
  const geminiModel = process.env.GEMINI_MODEL || geminiModelDefault;
  if (!geminiApiKey) {
    throw new Error("Missing GEMINI_API_KEY");
  }
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${geminiApiKey}`;
  type GeminiPart = { text?: string; fileData?: { fileUri: string } };
  type GeminiContent = { role: string; parts: GeminiPart[] };
  const contents: GeminiContent[] = input.history.map((message) => ({
    role: message.role === "assistant" ? "model" : "user",
    parts: [{ text: message.content }],
  }));
  const normalizedFileId = input.fileId.startsWith("files/")
    ? input.fileId.slice("files/".length)
    : input.fileId;
  contents.push({
    role: "user",
    parts: [
      { text: input.prompt },
      {
        fileData: {
          fileUri: `https://generativelanguage.googleapis.com/files/${normalizedFileId}`,
        },
      },
    ],
  });
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: buildGeminiSystemInstruction() }],
      },
      contents,
    }),
  });
  if (!response.ok) {
    const message = await response.text().catch(() => "");
    throw new Error(`Gemini error ${response.status}: ${message}`);
  }
  const data = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    throw new Error("Empty Gemini response");
  }
  return text.trim();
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
    const paper = await createPaperWithGemini({
      repo,
      buffer,
      pdfPath,
      title,
      authors,
      pageCount,
      log: request.log,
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
    const stem = path.basename(withExt, path.extname(withExt));
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const targetName = `${stem}-${suffix}.pdf`;
    const targetPath = path.resolve(root, targetName);
    if (!targetPath.startsWith(root + path.sep)) {
      return reply.code(400).send({ message: "Invalid storage path" });
    }

    const response = await fetch(parsedUrl.toString());
    if (!response.ok || !response.body) {
      return reply
        .code(400)
        .send({ message: `Failed to download (${response.status})` });
    }
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.toLowerCase().includes("pdf")) {
      return reply
        .code(400)
        .send({ message: "URL does not point to a PDF" });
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

    const paper = await createPaperWithGemini({
      repo,
      buffer,
      pdfPath: targetName,
      title,
      authors,
      pageCount,
      log: request.log,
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
      highlightText?: string;
    };
    if (!body?.pageNumber || body.pageNumber < 1) {
      return reply.code(400).send({ message: "Invalid pageNumber" });
    }
    if (!body.rects?.length || !body.rects.every(isValidRect)) {
      return reply.code(400).send({ message: "Invalid rects" });
    }

    const highlightText = body.highlightText?.trim();
    const highlight = await repo.createHighlight({
      paperId: id,
      pageNumber: body.pageNumber,
      rects: body.rects,
      noteText: body.noteText?.trim(),
      highlightText: highlightText ? highlightText.slice(0, 2000) : undefined,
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

  app.post("/api/highlights/:highlightId/ask-ai", async (request, reply) => {
    const { highlightId } = request.params as { highlightId: string };
    const id = Number(highlightId);
    if (!Number.isFinite(id)) {
      return reply.code(400).send({ message: "Invalid highlightId" });
    }
    const body = request.body as { question?: string; highlightText?: string };
    const question = body?.question?.trim();
    if (!question) {
      return reply.code(400).send({ message: "Missing question" });
    }

    const highlight = await repo.getHighlight(id);
    if (!highlight) {
      return reply.code(404).send({ message: "Highlight not found" });
    }

    const paper = await repo.getById(highlight.paperId);
    if (!paper) {
      return reply.code(404).send({ message: "Paper not found" });
    }
    if (!paper.geminiFileId) {
      return reply.code(400).send({ message: "Missing Gemini file id" });
    }

    const highlightText = (
      body.highlightText?.trim() ||
      highlight.highlightText ||
      ""
    ).slice(0, 2000);
    if (highlightText && !highlight.highlightText) {
      await repo.updateHighlightText(id, highlightText);
      highlight.highlightText = highlightText;
    }

    const history = (highlight.aiMessages ?? []).map((message) => ({
      role: message.role,
      content: message.content,
    }));

    try {
      const prompt = buildGeminiPrompt({
        paperTitle: paper.title,
        paperAuthors: paper.authors,
        pdfPath: paper.pdfPath,
        pageNumber: highlight.pageNumber,
        highlightText,
        question,
      });
      const answer = await askGemini({
        fileId: paper.geminiFileId,
        prompt,
        history,
      });

      await repo.addHighlightAiMessage({
        highlightId: id,
        role: "user",
        content: question,
      });
      await repo.addHighlightAiMessage({
        highlightId: id,
        role: "assistant",
        content: answer,
      });

      const messages = await repo.listHighlightAiMessages(id);
      return reply.send({ messages });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Gemini request failed";
      request.log.error(
        { err: error, highlightId: id, paperId: highlight.paperId },
        "ask-ai failed",
      );
      return reply.code(502).send({ message });
    }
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

  app.delete("/api/papers/:paperId", async (request, reply) => {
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
    if (stat && !stat.isFile()) {
      return reply.code(400).send({ message: "PDF path is not a file" });
    }
    if (stat?.isFile()) {
      try {
        await fs.promises.unlink(resolvedPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          request.log.error(
            { err: error, paperId: id, pdfPath: paper.pdfPath },
            "delete paper file failed",
          );
          return reply.code(500).send({ message: "Failed to delete PDF file" });
        }
      }
    }

    const deleted = await repo.deletePaper(id);
    if (!deleted) {
      return reply.code(404).send({ message: "Paper not found" });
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
