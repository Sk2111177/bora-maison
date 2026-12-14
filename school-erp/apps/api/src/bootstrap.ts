import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import type { NextFunction, Response } from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import type { AppRequest } from './common/context.js';
import type { AppConfig } from './config.js';

/** Limiteur simple par IP (fenêtre glissante d'une minute, mémoire locale).
 *  En déploiement multi-instances, le remplacer par un limiteur Redis. */
function rateLimiter(perMinute: number) {
  const hits = new Map<string, { n: number; reset: number }>();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  }, 60_000).unref();
  return (req: AppRequest, res: Response, next: NextFunction) => {
    const key = req.ip ?? 'unknown';
    const now = Date.now();
    const e = hits.get(key);
    if (!e || e.reset < now) hits.set(key, { n: 1, reset: now + 60_000 });
    else if (++e.n > perMinute) {
      res.status(429).json({ statusCode: 429, code: 'RATE_LIMITED', message: 'Trop de requêtes' });
      return;
    }
    next();
  };
}

export async function createApp(config: AppConfig) {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(config), {
    logger: config.NODE_ENV === 'test' ? ['error'] : ['log', 'warn', 'error'],
    bodyParser: false,
  });
  app.set('trust proxy', config.TRUST_PROXY_HOPS);
  app.disable('x-powered-by');
  app.use((req: AppRequest, res: Response, next: NextFunction) => {
    req.requestId = randomUUID();
    res.setHeader('X-Request-Id', req.requestId);
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(helmet());
  app.use(rateLimiter(config.RATE_LIMIT_PER_MINUTE));
  app.useBodyParser('json', { limit: '1mb' });
  app.use(cookieParser());
  app.setGlobalPrefix('api/v1');
  app.enableShutdownHooks();
  return app;
}
