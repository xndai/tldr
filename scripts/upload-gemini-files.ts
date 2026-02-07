import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import dotenv from "dotenv";

dotenv.config();

const dbPath = process.env.TLDR_DB_PATH;
const docsRoot = process.env.TLDR_DOCUMENT_ROOT ?? process.cwd();
const apiKey = process.env.GEMINI_API_KEY;

if (!dbPath) {
  console.error("TLDR_DB_PATH is not set.");
  process.exit(1);
}

if (!apiKey) {
  console.error("GEMINI_API_KEY is not set.");
  process.exit(1);
}

const db = new Database(dbPath);

const updateGeminiId = db.prepare(
  "UPDATE papers SET gemini_file_id = ? WHERE id = ?",
);

const rows = db
  .prepare("SELECT id, pdf_path, gemini_file_id FROM papers ORDER BY id")
  .all() as Array<{ id: number; pdf_path: string; gemini_file_id: string | null }>;

const uploadPdf = async (filePath: string): Promise<string | null> => {
  const buffer = await fs.promises.readFile(filePath);
  const response = await fetch(
    `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${apiKey}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/pdf",
        "X-Goog-Upload-Protocol": "raw",
      },
      body: buffer,
    },
  );
  if (!response.ok) {
    console.warn(`Upload failed (${response.status}) for ${filePath}`);
    return null;
  }
  const data = (await response.json()) as {
    name?: string;
    uri?: string;
    file?: { name?: string; uri?: string };
  };
  return data.file?.name ?? data.file?.uri ?? data.name ?? data.uri ?? null;
};

const run = async () => {
  for (const row of rows) {
    if (row.gemini_file_id) {
      continue;
    }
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
      const geminiId = await uploadPdf(resolved);
      if (!geminiId) continue;
      updateGeminiId.run(geminiId, row.id);
      console.log(`Uploaded ${row.id}: ${geminiId}`);
    } catch (error) {
      console.warn(`Failed to upload ${resolved}:`, error);
    }
  }
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
