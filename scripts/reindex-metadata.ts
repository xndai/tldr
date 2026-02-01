import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import pdfParse from "pdf-parse";

const dbPath = process.env.TLDR_DB_PATH;
const docsRoot = process.env.TLDR_DOCUMENT_ROOT ?? process.cwd();

if (!dbPath) {
  console.error("TLDR_DB_PATH is not set.");
  process.exit(1);
}

const db = new Database(dbPath);

const parseAuthors = (raw: string | undefined): string[] => {
  if (!raw) return [];
  return raw
    .split(/,|;|and/gi)
    .map((value) => value.trim())
    .filter(Boolean);
};

const extractMetadata = async (filePath: string) => {
  const buffer = await fs.promises.readFile(filePath);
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
    path.basename(filePath, path.extname(filePath));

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
