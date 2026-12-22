import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { resolve } from 'node:path';
import { Api } from './http/controller.js';
import { tenant } from './platform/runtime.js';

const env = process.env;
@Module({ controllers: [Api] })
class App {}
await tenant.setup(new URL('../../sql/', import.meta.url), env);
const app = await NestFactory.create(App, { bodyParser: false, logger: ['error', 'warn'] });
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'self'; frame-ancestors 'none'",
  );
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'POST' && !req.is('application/json')) {
      res.status(415).json({ message: 'درخواست JSON لازم است.' });
      return;
    }
    if (req.method === 'POST' && req.get('Sec-Fetch-Site') === 'cross-site') {
      res.sendStatus(403);
      return;
    }
  }
  next();
});
const jsonSmall = express.json({ limit: '80kb' }),
  jsonChamber = express.json({ limit: '360kb' });
app.use((req: Request, res: Response, next: NextFunction) => {
  const chamberPost =
    req.method === 'POST' &&
    /^\/api\/(?:organizations|owner\/organizations\/(?:local|[a-f0-9-]{36}))\/?$/.test(req.path);
  return (chamberPost ? jsonChamber : jsonSmall)(req, res, next);
});
const web = resolve(env.WEB_ROOT ?? 'dist/web/browser');
app.use(express.static(web, { index: false }));
app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.method === 'GET' && req.path === '/') {
    res.sendFile(resolve(web, 'index.html'));
    return;
  }
  next();
});
await app.listen(Number(env.PORT ?? 8080), env.HOST ?? '127.0.0.1');
