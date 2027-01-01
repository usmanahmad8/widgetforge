export class JcsCanonicalizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JcsCanonicalizationError';
  }
}

function canonicalizeString(value: string): string {
  if (!value.isWellFormed()) {
    throw new JcsCanonicalizationError('JCS strings must be well-formed Unicode.');
  }
  return JSON.stringify(value);
}

function canonicalizeNumber(value: number): string {
  if (!Number.isFinite(value)) {
    throw new JcsCanonicalizationError('JCS only supports finite JSON numbers.');
  }
  // JSON.stringify implements ECMAScript Number-to-String; -0 becomes "0".
  return JSON.stringify(value);
}

function canonicalizeValue(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  if (typeof value === 'string') {
    return canonicalizeString(value);
  }
  if (typeof value === 'number') {
    return canonicalizeNumber(value);
  }
  if (Array.isArray(value)) {
    const elements: string[] = [];
    for (let index = 0; index < value.length; index += 1) {
      if (!(index in value)) {
        throw new JcsCanonicalizationError('JCS arrays must not contain holes.');
      }
      elements.push(canonicalizeValue(value[index]));
    }
    return `[${elements.join(',')}]`;
  }
  if (typeof value === 'object') {
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new JcsCanonicalizationError('JCS only supports plain JSON objects.');
    }
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    const members: string[] = [];
    for (const key of keys) {
      members.push(`${canonicalizeString(key)}:${canonicalizeValue(record[key])}`);
    }
    return `{${members.join(',')}}`;
  }
  throw new JcsCanonicalizationError(`JCS does not support values of type ${typeof value}.`);
}

/**
 * RFC 8785 JSON Canonicalization Scheme (JCS): deterministic UTF-8/JSON text with
 * lexicographically (UTF-16 code unit) sorted object keys and ECMAScript number output.
 */
export function canonicalizeJcs(value: unknown): string {
  return canonicalizeValue(value);
}
