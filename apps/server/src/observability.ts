import * as Sentry from "@sentry/node";
import { logger } from "./logger";

let sentryEnabled = false;

export function initObservability(): void {
  const dsn = process.env.SENTRY_DSN?.trim();

  if (!dsn) return;

  const parsedRate = Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? 0);
  const tracesSampleRate = Number.isFinite(parsedRate) ? parsedRate : 0;

  Sentry.init({
    dsn,
    environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || "development",
    tracesSampleRate,
  });

  sentryEnabled = true;
  logger.info({ event: "sentry_initialized" }, "Sentry observability initialized");
}

export function captureException(error: unknown): void {
  if (!sentryEnabled) return;
  Sentry.captureException(error);
}

export async function flushObservability(timeoutMs = 2000): Promise<void> {
  if (!sentryEnabled) return;
  await Sentry.flush(timeoutMs);
}
