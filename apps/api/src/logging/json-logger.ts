import type { LoggerService } from '@nestjs/common';

export type LogSink = (line: string) => void;

const defaultSink: LogSink = (line) => {
  process.stdout.write(`${line}\n`);
};

const CREDENTIAL_URL_PATTERN = /(\b[a-z][a-z0-9+.-]*:\/\/)([^@\s/]+)@/gi;
const AUTH_SCHEME_PATTERN = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const SENSITIVE_ASSIGNMENT_PATTERN =
  /\b(password|passwd|secret|token|authorization|api[_-]?key|cookie|set-cookie)\b(["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;"'}\]]+)/gi;

const MAX_MESSAGE_LENGTH = 2_000;
const MAX_TRACE_LENGTH = 4_000;

/** Redacts URL userinfo, auth schemes, and common secret assignments from a log string. */
export function redactSensitiveText(value: string): string {
  return value
    .replace(CREDENTIAL_URL_PATTERN, '$1[REDACTED]@')
    .replace(AUTH_SCHEME_PATTERN, '$1 [REDACTED]')
    .replace(SENSITIVE_ASSIGNMENT_PATTERN, '$1$2[REDACTED]');
}

function normalizeMessage(message: unknown): string {
  if (typeof message === 'string') {
    return message;
  }
  if (typeof message === 'number' || typeof message === 'boolean') {
    return String(message);
  }
  if (message instanceof Error) {
    return message.message;
  }
  return '[unstructured log payload omitted]';
}

function safeText(value: string, maxLength: number): string {
  const redacted = redactSensitiveText(value);
  return redacted.length > maxLength ? `${redacted.slice(0, maxLength)}...` : redacted;
}

type LogLevel = 'info' | 'warn' | 'error' | 'debug' | 'verbose' | 'fatal';

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  fatal: 0,
  error: 1,
  warn: 2,
  info: 3,
  debug: 4,
  verbose: 5,
};

/** Thresholds use the validated `LOG_LEVEL` values; `trace` includes verbose logs. */
const THRESHOLD_PRIORITY: Record<string, number> = {
  fatal: 0,
  error: 1,
  warn: 2,
  info: 3,
  debug: 4,
  trace: 5,
  silent: -1,
};

const DEFAULT_THRESHOLD = 3;

/**
 * Minimal structured (JSON-lines) Nest logger.
 *
 * It never dumps arbitrary object payloads or secrets, redacts URL credentials,
 * auth schemes, and common secret assignments, and omits stack traces in production.
 */
export class JsonLogger implements LoggerService {
  private readonly nodeEnv: string;
  private readonly write: LogSink;
  private readonly threshold: number;

  constructor(nodeEnv: string, write: LogSink = defaultSink, logLevel = 'info') {
    this.nodeEnv = nodeEnv;
    this.write = write;
    this.threshold = THRESHOLD_PRIORITY[logLevel] ?? DEFAULT_THRESHOLD;
  }

  log(message: unknown, context?: string): void {
    this.writeLine('info', message, context);
  }

  error(message: unknown, traceOrContext?: unknown, context?: string): void {
    let trace: string | undefined;
    let resolvedContext = context;

    if (typeof traceOrContext === 'string') {
      if (context === undefined && !traceOrContext.includes('\n') && traceOrContext.length <= 80) {
        resolvedContext = traceOrContext;
      } else {
        trace = traceOrContext;
      }
    }

    this.writeLine('error', message, resolvedContext, trace);
  }

  warn(message: unknown, context?: string): void {
    this.writeLine('warn', message, context);
  }

  debug(message: unknown, context?: string): void {
    this.writeLine('debug', message, context);
  }

  verbose(message: unknown, context?: string): void {
    this.writeLine('verbose', message, context);
  }

  fatal(message: unknown, context?: string): void {
    this.writeLine('fatal', message, context);
  }

  private writeLine(level: LogLevel, message: unknown, context?: string, trace?: string): void {
    if (LEVEL_PRIORITY[level] > this.threshold) {
      return;
    }

    const entry: Record<string, unknown> = {
      timestamp: new Date().toISOString(),
      level,
      message: safeText(normalizeMessage(message), MAX_MESSAGE_LENGTH),
    };

    if (context) {
      entry.context = safeText(context, 200);
    }
    if (trace && this.nodeEnv !== 'production') {
      entry.trace = safeText(trace, MAX_TRACE_LENGTH);
    }

    this.write(JSON.stringify(entry));
  }
}
