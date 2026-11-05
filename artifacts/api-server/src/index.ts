import app from "./app";
import { pool } from "@workspace/db";
import { applyStartupMigrations } from "./lib/startup-migrations";
import { logger } from "./lib/logger";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

async function start() {
  await applyStartupMigrations(pool);
  app.listen(port, (err) => {
    if (err) {
      logger.error({ err }, "Error listening on port");
      process.exit(1);
    }
    logger.info({ port }, "Server listening");
  });
}
start().catch(error => {
  logger.error({ code: (error as { code?: string }).code }, "Database migrations failed; server startup stopped.");
  void pool.end().finally(() => { process.exitCode = 1; });
});
