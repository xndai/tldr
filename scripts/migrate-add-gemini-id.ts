import Database from "better-sqlite3";
import dotenv from "dotenv";

dotenv.config();

const dbPath = process.env.TLDR_DB_PATH;

if (!dbPath) {
  console.error("TLDR_DB_PATH is not set.");
  process.exit(1);
}

const db = new Database(dbPath);

try {
  db.exec("ALTER TABLE papers ADD COLUMN gemini_file_id TEXT");
  console.log("Added gemini_file_id column.");
} catch (error) {
  console.log("gemini_file_id column already exists.");
}
