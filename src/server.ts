import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import path from "node:path";
import { createInMemoryPapersRepository } from "./data/papers-repo.js";
import { createSqlitePapersRepository } from "./data/sqlite-papers-repo.js";
import { registerPapersRoutes } from "./routes/papers.js";

const app = Fastify({
  logger: {
    timestamp: () => `,"time":"${new Date().toISOString()}"`,
  },
});

app.register(fastifyStatic, {
  root: path.join(process.cwd(), "public"),
  prefix: "/",
});

const repo = process.env.TLDR_DB_PATH
  ? createSqlitePapersRepository(process.env.TLDR_DB_PATH)
  : createInMemoryPapersRepository();
const papersRoot = process.env.TLDR_DOCUMENT_ROOT ?? process.cwd();
registerPapersRoutes(app, repo, { papersRoot });

const port = Number(process.env.TLDR_PORT ?? 3000);
const host = process.env.TLDR_HOST ?? "0.0.0.0";

app
  .listen({ port, host })
  .then(() => {
    app.log.info({ port }, "TLDR API server running");
  })
  .catch((error) => {
    app.log.error(error, "Failed to start server");
    process.exit(1);
  });
