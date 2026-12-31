import {
  Global,
  Inject,
  Module,
  type DynamicModule,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Redis } from 'ioredis';

import type { ApiEnv } from '@widgetforge/validation';

export const REDIS_CLIENT = Symbol('REDIS_CLIENT');

const REDIS_CONNECT_TIMEOUT_MS = 2_000;
const REDIS_PING_TIMEOUT_MS = 1_000;
const REDIS_SHUTDOWN_TIMEOUT_MS = 2_000;

export function createRedisClient(redisUrl: string): Redis {
  const client = new Redis(redisUrl, {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: REDIS_CONNECT_TIMEOUT_MS,
    retryStrategy: (times) => Math.min(times * 250, 5_000),
  });

  // ioredis emits `error` for connection failures. Without a listener Node reports it
  // as an unhandled error event; readiness already exposes failures through PING.
  client.on('error', () => undefined);
  return client;
}

/**
 * Returns only after a successful PING. Any connection/command/timeout failure rejects;
 * the readiness layer converts that to a safe `error` status.
 */
export async function checkRedisConnection(
  client: Redis,
  timeoutMs: number = REDIS_PING_TIMEOUT_MS,
): Promise<void> {
  let timer: NodeJS.Timeout | undefined;

  try {
    const ping = (async () => {
      if (client.status === 'wait') {
        await client.connect();
      }
      return client.ping();
    })();

    const pong = await Promise.race([
      ping,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('Redis health check timed out'));
        }, timeoutMs);
        timer.unref();
      }),
    ]);

    if (pong !== 'PONG') {
      throw new Error('Unexpected Redis PING response');
    }
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function isRedisEnded(client: Redis): boolean {
  // Read through a helper so TypeScript does not narrow `status` across awaits.
  return client.status === 'end';
}

function createEndWaiter(
  client: Redis,
  timeoutMs: number,
): { promise: Promise<void>; cancel: () => void } {
  let timer: NodeJS.Timeout | undefined;
  let onEnd: (() => void) | undefined;

  const promise = new Promise<void>((resolve) => {
    onEnd = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      resolve();
    };
    client.once('end', onEnd);
    timer = setTimeout(() => {
      if (!isRedisEnded(client)) {
        client.disconnect();
      }
      resolve();
    }, timeoutMs);
    timer.unref();
  });

  return {
    promise,
    cancel: () => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      if (onEnd !== undefined) {
        client.off('end', onEnd);
      }
    },
  };
}

/**
 * Closes the client for graceful shutdown and waits until the connection ends (bounded).
 * Never throws: a failed QUIT falls back to an immediate disconnect.
 */
export async function closeRedisClient(client: Redis): Promise<void> {
  if (isRedisEnded(client)) {
    return;
  }
  if (client.status === 'wait') {
    client.disconnect();
    return;
  }

  const waiter = createEndWaiter(client, REDIS_SHUTDOWN_TIMEOUT_MS);
  try {
    await Promise.race([client.quit().then(() => undefined), waiter.promise]);
  } catch {
    client.disconnect();
  }

  if (isRedisEnded(client)) {
    waiter.cancel();
  } else {
    await waiter.promise;
  }
}

@Global()
@Module({})
export class RedisModule implements OnApplicationShutdown {
  constructor(@Inject(REDIS_CLIENT) private readonly client: Redis) {}

  static register(env: ApiEnv): DynamicModule {
    return {
      module: RedisModule,
      global: true,
      providers: [
        {
          provide: REDIS_CLIENT,
          useFactory: () => createRedisClient(env.REDIS_URL),
        },
      ],
      exports: [REDIS_CLIENT],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await closeRedisClient(this.client);
  }
}
