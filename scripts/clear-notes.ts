import Database from "better-sqlite3";

const dbPath = process.env.TLDR_DB_PATH;

if (!dbPath) {
  console.error("TLDR_DB_PATH is not set.");
  process.exit(1);
}

const db = new Database(dbPath);

const notesDeleted = db.prepare("DELETE FROM highlight_notes").run();
const highlightsDeleted = db.prepare("DELETE FROM paper_highlights").run();

console.log(
  `Deleted ${notesDeleted.changes} notes and ${highlightsDeleted.changes} highlights.`,
);
