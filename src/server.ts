import Fastify from "fastify";
import { createInMemoryPapersRepository } from "./data/papers-repo";
import { createSqlitePapersRepository } from "./data/sqlite-papers-repo";
import { registerPapersRoutes } from "./routes/papers";

const app = Fastify({ logger: true });

const repo = process.env.TLDR_DB_PATH
  ? createSqlitePapersRepository(process.env.TLDR_DB_PATH)
  : createInMemoryPapersRepository();
const papersRoot = process.env.TLDR_DOCUMENT_ROOT ?? process.cwd();
registerPapersRoutes(app, repo, { papersRoot });

const port = Number(process.env.TLDR_PORT ?? 3000);

app
  .listen({ port, host: "0.0.0.0" })
  .then(() => {
    app.log.info({ port }, "TLDR API server running");
  })
  .catch((error) => {
    app.log.error(error, "Failed to start server");
    process.exit(1);
  });
