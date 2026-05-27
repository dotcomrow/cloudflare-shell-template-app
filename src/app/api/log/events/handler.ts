import { NextRequest, NextResponse } from "next/server";
import { createServerLogger } from "@lib/cms/logging";
import {
  type BrowserClientLogEvent,
  forwardBrowserLogsToGcp,
} from "@lib/server/gcpLogging";

type LogLevel = "debug" | "info" | "warn" | "error";

const DEFAULT_MAX_REQUEST_BYTES = 128 * 1024;
const DEFAULT_MAX_EVENTS = 120;
const DEFAULT_MAX_STRING_LENGTH = 320;
const MAX_SANITIZE_DEPTH = 4;
const MAX_SANITIZE_ARRAY_ITEMS = 30;
const MAX_SANITIZE_OBJECT_KEYS = 50;
const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  Pragma: "no-cache",
  Expires: "0",
};

const log = createServerLogger("client-log-events-api");

function asNonEmptyString(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  return value.trim();
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

function truncateString(value: string, max = DEFAULT_MAX_STRING_LENGTH): string {
  if (value.length <= max) {
    return value;
  }
  return `${value.slice(0, max)}...[truncated:${value.length}]`;
}

function normalizeLevel(value: unknown): LogLevel | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.trim().toLowerCase();
  if (
    normalized === "debug" ||
    normalized === "info" ||
    normalized === "warn" ||
    normalized === "error"
  ) {
    return normalized;
  }
  return null;
}

function readPositiveInt(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, parsed));
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === "string") {
    return truncateString(value);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (depth >= MAX_SANITIZE_DEPTH) {
    return "[truncated-depth]";
  }
  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_SANITIZE_ARRAY_ITEMS)
      .map((entry) => sanitizeValue(entry, depth + 1));
  }
  if (typeof value === "object") {
    const input = asRecord(value);
    const entries = Object.entries(input).slice(0, MAX_SANITIZE_OBJECT_KEYS);
    const output: Record<string, unknown> = {};
    for (const [key, entryValue] of entries) {
      output[truncateString(key, 80)] = sanitizeValue(entryValue, depth + 1);
    }
    return output;
  }
  return truncateString(String(value));
}

function normalizeTimestamp(value: unknown): string {
  const source = asNonEmptyString(value);
  if (!source) {
    return new Date().toISOString();
  }
  const parsed = new Date(source);
  if (Number.isNaN(parsed.getTime())) {
    return new Date().toISOString();
  }
  return parsed.toISOString();
}

function normalizeLogEvent(value: unknown): BrowserClientLogEvent | null {
  const record = asRecord(value);
  const level = normalizeLevel(record.level);
  const scope = truncateString(asNonEmptyString(record.scope), 120);
  const event = truncateString(asNonEmptyString(record.event), 160);
  if (!level || !scope || !event) {
    return null;
  }

  const details = sanitizeValue(record.details);
  const context = sanitizeValue(record.context);

  const normalized: BrowserClientLogEvent = {
    timestamp: normalizeTimestamp(record.timestamp),
    channel: truncateString(asNonEmptyString(record.channel) || "client", 40),
    level,
    scope,
    event,
    ...(details && typeof details === "object" && !Array.isArray(details)
      ? { details: details as Record<string, unknown> }
      : {}),
    ...(context && typeof context === "object" && !Array.isArray(context)
      ? { context: context as Record<string, unknown> }
      : {}),
  };
  return normalized;
}

function levelCounts(events: BrowserClientLogEvent[]): Record<LogLevel, number> {
  const counts: Record<LogLevel, number> = {
    debug: 0,
    info: 0,
    warn: 0,
    error: 0,
  };
  for (const event of events) {
    counts[event.level] += 1;
  }
  return counts;
}

export async function handleLogEventsRequest(request: NextRequest) {
  const maxRequestBytes = readPositiveInt(
    process.env.APP_LOG_INGEST_MAX_REQUEST_BYTES,
    DEFAULT_MAX_REQUEST_BYTES,
    1024,
    1024 * 1024,
  );
  const maxEvents = readPositiveInt(
    process.env.APP_LOG_INGEST_MAX_EVENTS,
    DEFAULT_MAX_EVENTS,
    1,
    500,
  );

  const rawBody = await request.text();
  if (rawBody.length > maxRequestBytes) {
    log.warn("request_rejected_body_too_large", {
      path: request.nextUrl.pathname,
      length: rawBody.length,
      maxRequestBytes,
    });
    return NextResponse.json(
      {
        ok: false,
        error: "Payload too large.",
      },
      {
        status: 413,
        headers: NO_STORE_HEADERS,
      },
    );
  }

  let parsedBody: unknown;
  try {
    parsedBody = rawBody ? JSON.parse(rawBody) : {};
  } catch {
    log.warn("request_rejected_invalid_json", {
      path: request.nextUrl.pathname,
      length: rawBody.length,
    });
    return NextResponse.json(
      {
        ok: false,
        error: "Invalid JSON payload.",
      },
      {
        status: 400,
        headers: NO_STORE_HEADERS,
      },
    );
  }

  const payload = asRecord(parsedBody);
  const rawEvents = Array.isArray(payload.events) ? payload.events : [];
  const acceptedEvents: BrowserClientLogEvent[] = [];
  for (const entry of rawEvents.slice(0, maxEvents)) {
    const normalized = normalizeLogEvent(entry);
    if (!normalized) {
      continue;
    }
    acceptedEvents.push(normalized);
  }

  if (acceptedEvents.length === 0) {
    log.warn("request_rejected_no_valid_events", {
      path: request.nextUrl.pathname,
      inputCount: rawEvents.length,
    });
    return NextResponse.json(
      {
        ok: false,
        error: "No valid log events found.",
      },
      {
        status: 400,
        headers: NO_STORE_HEADERS,
      },
    );
  }

  const source = truncateString(asNonEmptyString(payload.source) || "suncoast-shell", 60);
  const counts = levelCounts(acceptedEvents);
  log.info("batch_received", {
    source,
    inputCount: rawEvents.length,
    acceptedCount: acceptedEvents.length,
    droppedCount: rawEvents.length - acceptedEvents.length,
    counts,
    path: request.nextUrl.pathname,
  });

  for (const event of acceptedEvents) {
    if (event.level === "warn") {
      log.warn("client_event", {
        source,
        scope: event.scope,
        event: event.event,
        context: event.context ?? {},
      });
    } else if (event.level === "error") {
      log.error("client_event", {
        source,
        scope: event.scope,
        event: event.event,
        context: event.context ?? {},
      });
    }
  }

  const gcpResult = await forwardBrowserLogsToGcp(acceptedEvents, {
    source,
    requestPath: request.nextUrl.pathname,
    userAgent: truncateString(request.headers.get("user-agent") ?? "", 200),
    requestId: request.headers.get("cf-ray") ?? undefined,
  });

  if (gcpResult.sent) {
    log.info("gcp_forward_success", { count: gcpResult.count, source });
  } else if (gcpResult.error) {
    log.warn("gcp_forward_failed", {
      source,
      reason: gcpResult.reason,
      error: gcpResult.error,
    });
  } else {
    log.debug("gcp_forward_skipped", {
      source,
      reason: gcpResult.reason,
    });
  }

  return NextResponse.json(
    {
      ok: true,
      acceptedCount: acceptedEvents.length,
      droppedCount: rawEvents.length - acceptedEvents.length,
      gcp: gcpResult.sent
        ? { sent: true, count: gcpResult.count }
        : { sent: false, reason: gcpResult.reason },
    },
    {
      status: 202,
      headers: NO_STORE_HEADERS,
    },
  );
}
