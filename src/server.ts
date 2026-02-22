import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createInMemoryPapersRepository } from "./data/papers-repo.js";
import { createSqlitePapersRepository } from "./data/sqlite-papers-repo.js";
import { uploadPdfToGemini } from "./services/gemini.js";
import { registerPapersRoutes } from "./routes/papers.js";

const envPaths: string[] = [];
if (process.env.TLDR_SERVICE_ROOT) {
  envPaths.push(path.join(process.env.TLDR_SERVICE_ROOT, ".env"));
}
envPaths.push(path.join(process.cwd(), ".env"));
const moduleRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
envPaths.push(path.join(moduleRoot, ".env"));

const loadedEnv = envPaths.find((candidate) => fs.existsSync(candidate));
if (loadedEnv) {
  dotenv.config({ path: loadedEnv });
} else {
  dotenv.config();
}
console.info(
  "[tldr] env",
  JSON.stringify({
    cwd: process.cwd(),
    serviceRoot: process.env.TLDR_SERVICE_ROOT || null,
    envFile: loadedEnv || null,
    hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
    hasGrobidUrl: Boolean(process.env.GROBID_URL),
    grobidUrl: process.env.GROBID_URL || null,
  }),
);

const app = Fastify({
  logger: {
    timestamp: () => `,"time":"${new Date().toISOString()}"`,
  },
});

app.register(fastifyStatic, {
  root: path.join(process.cwd(), "public"),
  prefix: "/",
});

app.get("/config.js", async (_request, reply) => {
  const userName = process.env.TLDR_DEFAULT_USER_NAME || "user1";
  const safeUserName = userName.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  reply
    .type("application/javascript")
    .send(`window.TLDR_USER_NAME = "${safeUserName}";`);
});

const repo = process.env.TLDR_DB_PATH
  ? createSqlitePapersRepository(process.env.TLDR_DB_PATH)
  : createInMemoryPapersRepository();
const papersRoot = process.env.TLDR_DOCUMENT_ROOT ?? process.cwd();
registerPapersRoutes(app, repo, { papersRoot });

const DEFAULT_BACKFILL_MINUTES = 30;
const backfillMinutes = Number(process.env.GEMINI_BACKFILL_INTERVAL_MINUTES);
const backfillIntervalMinutes = Number.isFinite(backfillMinutes)
  ? backfillMinutes
  : DEFAULT_BACKFILL_MINUTES;
const GEMINI_BACKFILL_INTERVAL_MS = backfillIntervalMinutes * 60 * 1000;
const GEMINI_BACKFILL_STALE_MS = 40 * 60 * 60 * 1000;
let geminiBackfillRunning = false;

const runGeminiBackfill = async () => {
  if (!process.env.GEMINI_API_KEY) return;
  if (geminiBackfillRunning) return;
  geminiBackfillRunning = true;
  try {
    const papers = await repo.listPapersForGeminiBackfill();
    const now = Date.now();
    for (const paper of papers) {
      const last = paper.lastGeminiUploadAt
        ? Date.parse(paper.lastGeminiUploadAt)
        : 0;
      if (now - last < GEMINI_BACKFILL_STALE_MS) {
        continue;
      }
      const resolvedPath = path.resolve(papersRoot, paper.pdfPath);
      const buffer = await fs.promises.readFile(resolvedPath).catch(() => null);
      if (!buffer) {
        app.log.warn(
          { paperId: paper.id, pdfPath: paper.pdfPath },
          "Gemini backfill missing file",
        );
        continue;
      }
      try {
        const geminiFileId = await uploadPdfToGemini(buffer, paper.pdfPath);
        await repo.updateGeminiUpload(
          paper.id,
          geminiFileId,
          new Date().toISOString(),
        );
        app.log.info(
          { paperId: paper.id, geminiFileId },
          "Gemini backfill uploaded",
        );
      } catch (error) {
        app.log.error(
          { err: error, paperId: paper.id },
          "Gemini backfill upload failed",
        );
      }
    }
  } finally {
    geminiBackfillRunning = false;
  }
};

const port = Number(process.env.TLDR_PORT ?? 3000);
const host = process.env.TLDR_HOST ?? "0.0.0.0";

app
  .listen({ port, host })
  .then(() => {
    app.log.info({ port }, "TLDR API server running");
    runGeminiBackfill().catch(() => undefined);
    setInterval(() => {
      runGeminiBackfill().catch(() => undefined);
    }, GEMINI_BACKFILL_INTERVAL_MS);
  })
  .catch((error) => {
    app.log.error(error, "Failed to start server");
    process.exit(1);
  });
