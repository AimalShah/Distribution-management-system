// Must stay first: it writes `process.env`, and every import below this line
// reads it at module scope (`config/env`) or on first query (`@dms/db`).
import "./config/dev-env";
import { prisma } from "@dms/db";
import { createApp } from "./app";
import { assertAuthIsSafe, host, port } from "./config/env";
import { logger } from "./logger";
import { captureException, flushObservability, initObservability } from "./observability";

initObservability();

assertAuthIsSafe();

const app = createApp();

const server = app.listen(port, host, () => {
  logger.info({ event: "server_started", host, port }, "server started");
});

const SHUTDOWN_TIMEOUT_MS = 10_000;

let shuttingDown = false;

async function shutdown(signal: string, exitCode = 0): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;

  logger.info({ event: "server_shutdown_start", signal }, "shutting down server");

  const forceExitTimer = setTimeout(() => {
    logger.error(
      { event: "server_shutdown_timeout", signal, timeoutMs: SHUTDOWN_TIMEOUT_MS },
      "forced exit after graceful shutdown timeout"
    );
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);

  forceExitTimer.unref();

  try {
    if (server.listening) {
      // Drains in-flight HTTP requests (including per-request Puppeteer PDF
      // renders, whose browsers are closed in their own `finally` blocks).
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }

    await prisma.$disconnect();
    await flushObservability(2000);
    logger.info({ event: "server_shutdown_complete", signal }, "server shut down cleanly");
  } catch (err) {
    logger.error({ event: "server_shutdown_error", signal, err }, "error during graceful shutdown");
    captureException(err);
    exitCode = 1;
  } finally {
    clearTimeout(forceExitTimer);
    process.exit(exitCode);
  }
}

process.on("SIGTERM", () => {
  void shutdown("SIGTERM", 0);
});

process.on("SIGINT", () => {
  void shutdown("SIGINT", 0);
});

process.on("unhandledRejection", (reason) => {
  logger.error({ event: "unhandled_rejection", err: reason }, "unhandled promise rejection");
  captureException(reason);
});

process.on("uncaughtException", (err) => {
  logger.fatal({ event: "uncaught_exception", err }, "uncaught exception");
  captureException(err);
  void shutdown("uncaughtException", 1);
});

export { app };
