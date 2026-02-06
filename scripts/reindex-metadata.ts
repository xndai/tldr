import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";

const dbPath = process.env.TLDR_DB_PATH;
const docsRoot = process.env.TLDR_DOCUMENT_ROOT ?? process.cwd();

if (!dbPath) {
  console.error("TLDR_DB_PATH is not set.");
  process.exit(1);
}

const db = new Database(dbPath);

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

const grobidUrl = process.env.GROBID_URL;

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
  if (!grobidUrl) return null;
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
    if (!response.ok) return null;
    const text = await response.text();
    const title = cleanTitleFinal(extractBibtexField(text, "title"));
    const authorText = extractBibtexField(text, "author");
    const authors = authorText ? parseAuthors(authorText) : [];
    if (!title && authors.length === 0) {
      return null;
    }
    return { title, authors };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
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

const extractMetadata = async (filePath: string) => {
  const buffer = await fs.promises.readFile(filePath);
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
    path.basename(filePath, path.extname(filePath));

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
      authors = parseAuthors(authorLine);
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

const updatePaper = db.prepare(
  `UPDATE papers SET title = ?, authors = ?, page_count = ? WHERE id = ?`,
);

const rows = db
  .prepare("SELECT id, pdf_path FROM papers ORDER BY id")
  .all() as Array<{ id: number; pdf_path: string }>;

const run = async () => {
  for (const row of rows) {
    const resolved = path.resolve(docsRoot, row.pdf_path);
    if (!resolved.startsWith(path.resolve(docsRoot) + path.sep)) {
      console.warn(`Skipping invalid path: ${row.pdf_path}`);
      continue;
    }
    if (!fs.existsSync(resolved)) {
      console.warn(`Missing file: ${resolved}`);
      continue;
    }
    try {
      const meta = await extractMetadata(resolved);
      updatePaper.run(
        meta.title,
        JSON.stringify(meta.authors),
        meta.pageCount,
        row.id,
      );
      console.log(`Updated ${row.id}: ${meta.title}`);
    } catch (error) {
      console.warn(`Failed to parse ${resolved}:`, error);
    }
  }
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
