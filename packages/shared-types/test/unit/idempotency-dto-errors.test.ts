import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  API_ERROR_CODES,
  buildIdempotencyFingerprintPayload,
  canonicalizeQuery,
  classifyIdempotencyRecord,
  computeIdempotencyFingerprint,
  createErrorEnvelope,
  defaultHttpStatusForError,
  ERROR_CATALOG,
  ERROR_CODES,
  errorEnvelopeSchema,
  IDEMPOTENCY_TTL_MS,
  idempotencyExpiresAt,
  idempotencyScopeKey,
  LOADER_ERROR_CODES,
  publishWidgetRequestSchema,
  publishWidgetResponseSchema,
  rollbackWidgetRequestSchema,
  rollbackWidgetResponseSchema,
  validationIssueSchema,
  widgetConfigInvalidDetailsSchema,
  type IdempotencyFingerprintInput,
} from '../../src/index.js';

interface IdempotencyVector {
  readonly name: string;
  readonly input: IdempotencyFingerprintInput;
  readonly expectedCanonicalPayload: string;
  readonly expectedFingerprint: string;
}

interface GoldenVectors {
  readonly idempotencyVectors: readonly IdempotencyVector[];
}

const golden = JSON.parse(
  readFileSync(new URL('../fixtures/golden-vectors.json', import.meta.url), 'utf8'),
) as GoldenVectors;

describe('idempotency fingerprint specification and vectors', () => {
  it.each(golden.idempotencyVectors)('matches frozen vector: $name', (vector) => {
    expect(buildIdempotencyFingerprintPayload(vector.input)).toBe(vector.expectedCanonicalPayload);
    expect(computeIdempotencyFingerprint(vector.input)).toBe(vector.expectedFingerprint);
    expect(vector.expectedFingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it('canonicalizes query strings, arrays, and objects identically', () => {
    const expected = 'a=0&a=1&b=hello%20world&special=~';
    expect(canonicalizeQuery('?b=hello+world&a=1&a=0&special=%7e')).toBe(expected);
    expect(canonicalizeQuery('b=hello%20world&special=~&a=0&a=1')).toBe(expected);
    expect(
      canonicalizeQuery([
        ['b', 'hello world'],
        ['special', '~'],
        ['a', '1'],
        ['a', '0'],
      ]),
    ).toBe(expected);
    expect(canonicalizeQuery({ b: 'hello world', special: '~', a: ['1', '0'] })).toBe(expected);
    expect(canonicalizeQuery(undefined)).toBe('');
    expect(canonicalizeQuery('')).toBe('');
  });

  it('is insensitive to method case, JSON key order, query order, and outer If-Match whitespace', () => {
    const base: IdempotencyFingerprintInput = {
      method: 'POST',
      path: '/v1/workspaces/ws_a/widgets/wid_a/publish',
      query: 'limit=20&cursor=abc',
      body: { draftRevision: 4, expectedLiveVersion: 3, note: 'Ship FAQ' },
      ifMatch: '"4"',
    };
    const equivalent: IdempotencyFingerprintInput = {
      method: 'post',
      path: '/v1/workspaces/ws_a/widgets/wid_a/publish',
      query: 'cursor=abc&limit=20',
      body: { note: 'Ship FAQ', expectedLiveVersion: 3, draftRevision: 4 },
      ifMatch: '  "4"  ',
    };

    expect(computeIdempotencyFingerprint(equivalent)).toBe(computeIdempotencyFingerprint(base));
  });

  it('changes for a different resource path, endpoint, query, body, or precondition header', () => {
    const base: IdempotencyFingerprintInput = {
      method: 'POST',
      path: '/v1/workspaces/ws_a/widgets/wid_a/publish',
      query: '',
      body: { draftRevision: 4 },
      ifMatch: '"4"',
    };
    const baseFingerprint = computeIdempotencyFingerprint(base);
    const variants: Array<[string, IdempotencyFingerprintInput]> = [
      ['other widget', { ...base, path: '/v1/workspaces/ws_a/widgets/wid_b/publish' }],
      ['other endpoint', { ...base, path: '/v1/workspaces/ws_a/widgets/wid_a/rollback' }],
      ['other workspace', { ...base, path: '/v1/workspaces/ws_b/widgets/wid_a/publish' }],
      ['query changed', { ...base, query: 'limit=21' }],
      ['body changed', { ...base, body: { draftRevision: 5 } }],
      ['ifMatch changed', { ...base, ifMatch: '"5"' }],
      ['ifMatch absent', { ...base, ifMatch: null }],
      ['no body vs empty object', { method: 'POST', path: base.path, ifMatch: base.ifMatch }],
    ];

    for (const [label, variant] of variants) {
      expect(computeIdempotencyFingerprint(variant), label).not.toBe(baseFingerprint);
    }
    expect(computeIdempotencyFingerprint(base)).toBe(baseFingerprint);
  });

  it('rejects malformed fingerprint inputs', () => {
    expect(() => computeIdempotencyFingerprint({ method: 'POST', path: '/v1/x?y=1' })).toThrow(
      RangeError,
    );
    expect(() => computeIdempotencyFingerprint({ method: '', path: '/v1/x' })).toThrow(RangeError);
    expect(() => computeIdempotencyFingerprint({ method: 'POST', path: 'relative' })).toThrow(
      RangeError,
    );
    expect(() =>
      computeIdempotencyFingerprint({ method: 'POST', path: '/v1/x', body: { bad: Number.NaN } }),
    ).toThrow();
  });

  it('scopes records by (workspaceId, principalId, key) and expires 24h after completion', () => {
    expect(IDEMPOTENCY_TTL_MS).toBe(24 * 60 * 60 * 1000);
    const completedAt = new Date('2027-01-01T00:00:00.000Z');
    expect(idempotencyExpiresAt(completedAt).toISOString()).toBe('2027-01-02T00:00:00.000Z');
    expect(() => idempotencyExpiresAt(new Date('invalid'))).toThrow(RangeError);

    expect(idempotencyScopeKey('ws_a', 'user_1', 'key_1234567890')).not.toBe(
      idempotencyScopeKey('ws_a', 'user_2', 'key_1234567890'),
    );
    expect(idempotencyScopeKey('ws_a', 'user_1', 'key_1234567890')).not.toBe(
      idempotencyScopeKey('ws_b', 'user_1', 'key_1234567890'),
    );
    expect(idempotencyScopeKey('ws_a', 'user_1', 'key_a')).not.toBe(
      idempotencyScopeKey('ws_a', 'user_1', 'key_b'),
    );
  });

  it('classifies absent, expired (including exact boundary), replay, and conflict records', () => {
    const now = new Date('2027-01-01T12:00:00.000Z');
    const fingerprint = 'a'.repeat(64);
    const record = {
      requestFingerprint: fingerprint,
      expiresAt: new Date('2027-01-01T13:00:00.000Z'),
    };

    expect(classifyIdempotencyRecord(null, { requestFingerprint: fingerprint, now })).toBe(
      'absent',
    );
    expect(classifyIdempotencyRecord(record, { requestFingerprint: fingerprint, now })).toBe(
      'replay',
    );
    expect(classifyIdempotencyRecord(record, { requestFingerprint: 'b'.repeat(64), now })).toBe(
      'conflict',
    );
    expect(
      classifyIdempotencyRecord(
        { ...record, expiresAt: new Date('2027-01-01T12:00:00.000Z') },
        { requestFingerprint: 'b'.repeat(64), now },
      ),
    ).toBe('expired');
  });
});

describe('publish and rollback DTOs', () => {
  it('accepts publish bodies with optional nullable expectedLiveVersion and bounded note', () => {
    expect(publishWidgetRequestSchema.parse({ draftRevision: 4 })).toEqual({ draftRevision: 4 });
    expect(
      publishWidgetRequestSchema.parse({
        draftRevision: 4,
        expectedLiveVersion: null,
        note: '  First publish  ',
      }),
    ).toEqual({ draftRevision: 4, expectedLiveVersion: null, note: 'First publish' });
    expect(publishWidgetRequestSchema.parse({ draftRevision: 1, expectedLiveVersion: 7 })).toEqual({
      draftRevision: 1,
      expectedLiveVersion: 7,
    });
  });

  it.each([
    {},
    { draftRevision: 0 },
    { draftRevision: 1.5 },
    { draftRevision: 1, expectedLiveVersion: 0 },
    { draftRevision: 1, expectedLiveVersion: '3' },
    { draftRevision: 1, note: 'x'.repeat(281) },
    { draftRevision: 1, extra: true },
  ])('rejects invalid publish body %j', (body) => {
    expect(publishWidgetRequestSchema.safeParse(body).success).toBe(false);
  });

  it('accepts rollback bodies with optional nullable expectedLiveVersion and bounded reason', () => {
    expect(rollbackWidgetRequestSchema.parse({ toVersion: 3 })).toEqual({ toVersion: 3 });
    expect(
      rollbackWidgetRequestSchema.parse({
        toVersion: 3,
        expectedLiveVersion: null,
        reason: '  Bad release  ',
      }),
    ).toEqual({ toVersion: 3, expectedLiveVersion: null, reason: 'Bad release' });
    expect(
      rollbackWidgetRequestSchema.safeParse({ toVersion: 0, expectedLiveVersion: 3 }).success,
    ).toBe(false);
    expect(
      rollbackWidgetRequestSchema.safeParse({ toVersion: 3, expectedLiveVersion: -1 }).success,
    ).toBe(false);
    expect(rollbackWidgetRequestSchema.safeParse({ toVersion: 3, unknown: 1 }).success).toBe(false);
  });

  it('enforces publish response no-op/created invariants', () => {
    expect(
      publishWidgetResponseSchema.safeParse({
        changed: true,
        draftRevision: 5,
        liveVersion: 3,
        version: 3,
      }).success,
    ).toBe(true);
    expect(
      publishWidgetResponseSchema.safeParse({
        changed: false,
        draftRevision: 5,
        liveVersion: 3,
        version: null,
      }).success,
    ).toBe(true);
    for (const invalid of [
      { changed: true, draftRevision: 5, liveVersion: 3, version: null },
      { changed: true, draftRevision: 5, liveVersion: 2, version: 3 },
      { changed: false, draftRevision: 5, liveVersion: 3, version: 3 },
      { changed: false, draftRevision: 5, liveVersion: null, version: null },
    ]) {
      expect(publishWidgetResponseSchema.safeParse(invalid).success, JSON.stringify(invalid)).toBe(
        false,
      );
    }
    expect(rollbackWidgetResponseSchema.safeParse({ changed: false, liveVersion: 3 }).success).toBe(
      true,
    );
    expect(
      rollbackWidgetResponseSchema.safeParse({ changed: true, liveVersion: null }).success,
    ).toBe(false);
  });
});

describe('error taxonomy and envelope', () => {
  it('contains every required stable API code and the loader codes', () => {
    for (const required of [
      'LIVE_VERSION_MISMATCH',
      'DRAFT_REVISION_MISMATCH',
      'IDEMPOTENCY_CONFLICT',
      'WIDGET_CONFIG_INVALID',
      'DRAFT_MIGRATION_FAILED',
      'WIDGET_TYPE_UNAVAILABLE',
      'ASSET_NOT_PUBLISHABLE',
      'VERSION_NOT_SUPPORTED',
      'VERSION_NOT_FOUND',
    ]) {
      expect(API_ERROR_CODES).toContain(required);
    }
    for (const loaderCode of [
      'POINTER_UNAVAILABLE',
      'POINTER_INVALID',
      'DOMAIN_NOT_ALLOWED',
      'MANIFEST_FETCH_FAILED',
      'MANIFEST_HASH_MISMATCH',
      'UNSUPPORTED_MANIFEST_VERSION',
      'BUNDLE_FAILED',
      'RENDER_FAILED',
    ]) {
      expect(LOADER_ERROR_CODES).toContain(loaderCode);
    }
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length);
    for (const code of ERROR_CODES) {
      expect(ERROR_CATALOG[code].message.length).toBeGreaterThan(0);
    }
  });

  it('maps HTTP statuses for API codes', () => {
    expect(defaultHttpStatusForError('VALIDATION_FAILED')).toBe(400);
    expect(defaultHttpStatusForError('NOT_FOUND')).toBe(404);
    expect(defaultHttpStatusForError('IDEMPOTENCY_CONFLICT')).toBe(409);
    expect(defaultHttpStatusForError('DRAFT_REVISION_MISMATCH')).toBe(412);
    expect(defaultHttpStatusForError('LIVE_VERSION_MISMATCH')).toBe(412);
    expect(defaultHttpStatusForError('PAYLOAD_TOO_LARGE')).toBe(413);
    expect(defaultHttpStatusForError('WIDGET_CONFIG_INVALID')).toBe(422);
    expect(defaultHttpStatusForError('RATE_LIMITED')).toBe(429);
    expect(defaultHttpStatusForError('SERVICE_UNAVAILABLE')).toBe(503);
  });

  it('builds and validates the one consistent error envelope without leaking internals', () => {
    const envelope = createErrorEnvelope({
      code: 'WIDGET_CONFIG_INVALID',
      requestId: 'req_01JABCDEF123',
      details: {
        errors: [{ path: 'items[2].url', code: 'INVALID_URL', message: 'Enter an https URL.' }],
      },
    });

    expect(envelope).toEqual({
      error: {
        code: 'WIDGET_CONFIG_INVALID',
        message: 'Widget configuration is invalid.',
        details: {
          errors: [{ path: 'items[2].url', code: 'INVALID_URL', message: 'Enter an https URL.' }],
        },
        requestId: 'req_01JABCDEF123',
      },
    });
    expect(errorEnvelopeSchema.parse(envelope)).toEqual(envelope);
    expect(createErrorEnvelope({ code: 'NOT_FOUND', requestId: 'req_12345678' })).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'The requested resource was not found.',
        requestId: 'req_12345678',
      },
    });
    expect(() => createErrorEnvelope({ code: 'NOT_FOUND', requestId: 'bad' })).toThrow();
    expect(errorEnvelopeSchema.safeParse({ ...envelope, extra: true }).success).toBe(false);
    expect(JSON.stringify(envelope)).not.toContain('stack');
    expect(JSON.stringify(envelope)).not.toContain('SQL');
  });

  it('validates field-error details for WIDGET_CONFIG_INVALID', () => {
    const details = widgetConfigInvalidDetailsSchema.parse({
      errors: [{ path: 'title', code: 'TOO_LONG', message: 'Title is too long.' }],
    });
    expect(details.errors).toHaveLength(1);
    expect(validationIssueSchema.safeParse({ path: '', code: 'bad', message: '' }).success).toBe(
      false,
    );
    expect(widgetConfigInvalidDetailsSchema.safeParse({ errors: [] }).success).toBe(false);
  });
});
