import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const staticDir = resolve(process.cwd(), '.next/static');
const textExtensions = new Set(['.js', '.mjs', '.css', '.json', '.txt', '.map', '.html']);
const forbidden = [
  {
    label: 'server-only import guard',
    pattern: /This module cannot be imported from a Client Component module/,
  },
  { label: 'server API_BASE_URL reference', pattern: /(?<!NEXT_PUBLIC_)API_BASE_URL/ },
  { label: 'DATABASE_URL reference', pattern: /DATABASE_URL/ },
  { label: 'REDIS_URL reference', pattern: /REDIS_URL/ },
  { label: 'CORS_ALLOWED_ORIGINS reference', pattern: /CORS_ALLOWED_ORIGINS/ },
  { label: 'POSTGRES_PASSWORD reference', pattern: /POSTGRES_PASSWORD/ },
];

function listFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFiles(fullPath));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

const files = listFiles(staticDir).filter((file) => {
  const lastDot = file.lastIndexOf('.');
  return lastDot !== -1 && textExtensions.has(file.slice(lastDot));
});

if (files.length === 0) {
  throw new Error(`No client build files found under ${staticDir}; run next build first.`);
}

const violations = [];
for (const file of files) {
  const content = readFileSync(file, 'utf8');
  for (const rule of forbidden) {
    if (rule.pattern.test(content)) {
      violations.push(`${relative(process.cwd(), file)}: ${rule.label}`);
    }
  }
}

if (violations.length > 0) {
  console.error('Client bundle env check failed:');
  for (const violation of violations) {
    console.error(`- ${violation}`);
  }
  process.exit(1);
}

console.log(
  `Client bundle env check passed: ${files.length} static files contain no server-only env references.`,
);
