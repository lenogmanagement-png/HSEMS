import app from "./app";
import { pool } from "@workspace/db";
import { applyStartupMigrations } from "./lib/startup-migrations";
import { logger } from "./lib/logger";
import { recoverToolboxPhotos } from "./lib/toolbox-photos";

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
  const startedAt = performance.now();
  logger.info({ stage: "database-migrations" }, "Checking required database schema before listening");
  await applyStartupMigrations(pool);
  logger.info(await recoverToolboxPhotos(), "Toolbox photograph recovery checked (source files preserved)");
  logger.info({ stage: "database-ready", durationMs: Math.round(performance.now() - startedAt) }, "Required database schema verified");
  const server = app.listen(port, (err) => {
    if (err) {
      logger.error({ err }, "Error listening on port");
      process.exit(1);
    }
    logger.info({ port, address: server.address(), durationMs: Math.round(performance.now() - startedAt) }, "Server listening");
  });
}
start().catch(error => {
  logger.error({ err: error }, "Database migrations failed; server startup stopped.");
  void pool.end().finally(() => { process.exitCode = 1; });
});
