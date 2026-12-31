import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const sourceDir = resolve(process.cwd(), 'src');
const clientDirective = /^['"]use client['"];?$/;
const forbiddenClientImport =
  /\bfrom\s+['"](?:@\/lib\/env|(?:\.\.?\/)+lib\/env(?:\.js)?|server-only)['"]/;

function listSourceFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...listSourceFiles(fullPath));
    } else if (entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name)) {
      files.push(fullPath);
    }
  }
  return files;
}

describe('client/server environment boundary', () => {
  it('never imports the shared env module from a client component', () => {
    const clientFiles = listSourceFiles(sourceDir).filter((file) => {
      const firstLine = readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .find((line) => line.trim().length > 0);
      return firstLine !== undefined && clientDirective.test(firstLine.trim());
    });

    expect(clientFiles.length).toBeGreaterThan(0);

    for (const file of clientFiles) {
      const content = readFileSync(file, 'utf8');
      expect(content, `${relative(sourceDir, file)} must not import server env`).not.toMatch(
        forbiddenClientImport,
      );
    }
  });
});
