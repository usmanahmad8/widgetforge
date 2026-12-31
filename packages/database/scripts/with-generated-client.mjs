import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const lockKey = createHash('sha256').update(packageDir).digest('hex').slice(0, 16);
const lockPath = join(tmpdir(), `widgetforge-prisma-generate-${lockKey}.lock`);
const staleAfterMs = 120_000;
const acquireTimeoutMs = 180_000;
const retryDelayMs = 50;
const isWindows = process.platform === 'win32';
const command = isWindows ? 'pnpm.cmd' : 'pnpm';

function sleep(ms) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function acquireLock() {
  const startedAt = Date.now();

  for (;;) {
    try {
      const descriptor = openSync(lockPath, 'wx');
      try {
        writeFileSync(
          descriptor,
          JSON.stringify({ pid: process.pid, packageDir, createdAt: new Date().toISOString() }),
        );
      } finally {
        closeSync(descriptor);
      }
      return;
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) {
        throw error;
      }

      try {
        const stats = statSync(lockPath);
        let stale = Date.now() - stats.mtimeMs > staleAfterMs;
        if (!stale) {
          try {
            const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
            stale = !isProcessAlive(lock.pid);
          } catch {
            // The lock file may be between creation and write; rely on the age check.
          }
        }
        if (stale) {
          unlinkSync(lockPath);
          continue;
        }
      } catch (statError) {
        if (statError instanceof Error && 'code' in statError && statError.code === 'ENOENT') {
          continue;
        }
        throw statError;
      }

      if (Date.now() - startedAt > acquireTimeoutMs) {
        throw new Error('Timed out waiting for the Prisma client generation lock.', {
          cause: error,
        });
      }
      await sleep(retryDelayMs);
    }
  }
}

function releaseLock() {
  try {
    unlinkSync(lockPath);
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
      throw error;
    }
  }
}

function run(commandName, args) {
  const result = spawnSync(commandName, args, {
    cwd: packageDir,
    env: process.env,
    shell: isWindows,
    stdio: 'inherit',
  });

  if (result.error) {
    throw result.error;
  }
  return result.status ?? 1;
}

process.on('exit', releaseLock);

await acquireLock();
let exitCode;
try {
  exitCode = run(command, ['exec', 'prisma', 'generate']);
  const [taskCommand, ...taskArgs] = process.argv.slice(2);
  if (exitCode === 0 && taskCommand) {
    exitCode = run(taskCommand, taskArgs);
  }
} finally {
  releaseLock();
}

process.exit(exitCode);
