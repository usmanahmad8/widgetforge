import { describe, expect, it } from 'vitest';

import { JsonLogger, redactSensitiveText } from '../../src/logging/json-logger.js';

function createCapture(
  nodeEnv = 'development',
  logLevel = 'info',
): {
  logger: JsonLogger;
  lines: string[];
  entry: () => Record<string, unknown>;
} {
  const lines: string[] = [];
  return {
    logger: new JsonLogger(nodeEnv, (line) => lines.push(line), logLevel),
    lines,
    entry: () => JSON.parse(lines.at(-1) ?? '{}') as Record<string, unknown>,
  };
}

describe('redactSensitiveText', () => {
  it.each([
    [
      'postgresql://app:super-secret@db.internal:5432/widgetforge',
      'postgresql://[REDACTED]@db.internal:5432/widgetforge',
    ],
    ['password=super-secret', 'password=[REDACTED]'],
    ["password = 'my secret phrase'", 'password = [REDACTED]'],
    ['{"password":"super-secret","token":"abc123"}', '{"password":[REDACTED],"token":[REDACTED]}'],
    ['Authorization: Bearer super-secret-token', 'Authorization: [REDACTED] [REDACTED]'],
    ['api_key: super-secret-key', 'api_key: [REDACTED]'],
    ['set-cookie: session=super-secret', 'set-cookie: [REDACTED]'],
  ])('redacts credentials in %s', (input, expected) => {
    expect(redactSensitiveText(input)).toBe(expected);
  });

  it('leaves non-sensitive text unchanged', () => {
    expect(redactSensitiveText('WidgetForge API listening on port 3001')).toBe(
      'WidgetForge API listening on port 3001',
    );
  });
});

describe('JsonLogger', () => {
  it('writes structured JSON lines with timestamp, level, message, and context', () => {
    const capture = createCapture();

    capture.logger.log('WidgetForge API listening on port 3001', 'Bootstrap');

    expect(capture.lines).toHaveLength(1);
    const entry = capture.entry();
    expect(entry).toMatchObject({
      level: 'info',
      message: 'WidgetForge API listening on port 3001',
      context: 'Bootstrap',
    });
    expect(typeof entry.timestamp).toBe('string');
    expect(new Date(entry.timestamp as string).toISOString()).toBe(entry.timestamp);
  });

  it('filters entries below the configured log level', () => {
    const capture = createCapture('development', 'warn');

    capture.logger.debug('debug message');
    capture.logger.log('info message');
    expect(capture.lines).toHaveLength(0);

    capture.logger.warn('warn message');
    capture.logger.error('error message');
    capture.logger.fatal('fatal message');
    expect(capture.lines).toHaveLength(3);
    expect(capture.lines.map((line) => (JSON.parse(line) as { level: string }).level)).toEqual([
      'warn',
      'error',
      'fatal',
    ]);

    const silent = createCapture('development', 'silent');
    silent.logger.fatal('suppressed');
    silent.logger.error('suppressed');
    silent.logger.log('suppressed');
    expect(silent.lines).toHaveLength(0);
  });

  it('maps Nest logger methods to expected levels', () => {
    const capture = createCapture('development', 'trace');
    capture.logger.warn('w', 'ctx');
    expect(capture.entry().level).toBe('warn');
    capture.logger.error('e', 'ctx');
    expect(capture.entry().level).toBe('error');
    capture.logger.debug('d', 'ctx');
    expect(capture.entry().level).toBe('debug');
    capture.logger.verbose('v', 'ctx');
    expect(capture.entry().level).toBe('verbose');
    capture.logger.fatal('f', 'ctx');
    expect(capture.entry().level).toBe('fatal');
  });

  it('redacts secrets from messages, contexts, and traces outside production', () => {
    const capture = createCapture('development');

    capture.logger.error(
      'connect postgresql://app:super-secret@db.internal:5432/widgetforge?password=another-secret',
      'Error: failed with password=trace-secret\n    at connect (db.ts:1:1)',
      'ExceptionsHandler',
    );

    const line = capture.lines[0] ?? '';
    expect(line).not.toContain('super-secret');
    expect(line).not.toContain('another-secret');
    expect(line).not.toContain('trace-secret');
    expect(line).toContain('[REDACTED]');
    expect(capture.entry()).toMatchObject({
      level: 'error',
      context: 'ExceptionsHandler',
    });
  });

  it('omits stack traces in production', () => {
    const capture = createCapture('production');

    capture.logger.error('boom', 'Error: boom\n    at secret (file.ts:1:1)', 'ExceptionsHandler');

    const entry = capture.entry();
    expect(entry).toMatchObject({
      level: 'error',
      message: 'boom',
      context: 'ExceptionsHandler',
    });
    expect(entry.trace).toBeUndefined();
    expect(JSON.stringify(entry)).not.toContain('secret (file.ts');
  });

  it('treats a short second error argument as context when no context is supplied', () => {
    const capture = createCapture();

    capture.logger.error('startup failed', 'Bootstrap');

    const entry = capture.entry();
    expect(entry.context).toBe('Bootstrap');
    expect(entry.trace).toBeUndefined();
  });

  it('never dumps unstructured object payloads', () => {
    const capture = createCapture();

    capture.logger.log({ password: 'super-secret', nested: { token: 'abc' } });

    const line = capture.lines[0] ?? '';
    expect(line).not.toContain('super-secret');
    expect(line).not.toContain('token');
    expect(capture.entry().message).toBe('[unstructured log payload omitted]');
  });

  it('uses Error messages safely and truncates oversized messages', () => {
    const capture = createCapture();

    capture.logger.error(new Error('failed with password=super-secret'));
    expect(capture.entry().message).toBe('failed with password=[REDACTED]');

    capture.logger.log('x'.repeat(2_500));
    const message = capture.entry().message as string;
    expect(message.length).toBe(2_003);
    expect(message.endsWith('...')).toBe(true);
  });
});
