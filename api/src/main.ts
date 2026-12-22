import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { resolve } from 'node:path';
import { Api } from './http/controller.js';
import { tenant } from './platform/runtime.js';
import { isAppRoute } from './http/web-routes.js';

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
// Public information and authenticated workspace stay on the same origin. The
// API middleware, controller, cookie Path=/ and CSRF checks above are unchanged.
app.use((req: Request, res: Response, next: NextFunction) => {
  if (!['GET', 'HEAD'].includes(req.method)) return next();
  const search = new URL(req.originalUrl, 'http://localhost').search;
  if (req.path === '/') {
    res.setHeader('Cache-Control', 'no-cache');
    return res.sendFile(resolve(web, 'landing.html'));
  }
  if (req.path === '/landing.html') return res.redirect(308, '/' + search);
  if (['/app', '/index.html', '/app/index.html'].includes(req.path))
    return res.redirect(308, '/app/' + search);
  if (isAppRoute(req.path.slice(1))) return res.redirect(308, '/app' + req.path + search);
  if (req.path === '/app/' || (req.path.startsWith('/app/') && isAppRoute(req.path.slice(5)))) {
    res.setHeader('Cache-Control', 'no-cache');
    return res.sendFile(resolve(web, 'index.html'));
  }
  next();
});
// Keep both the new app-relative assets and the previous root-relative asset
// addresses available. Never mount a catch-all SPA on /api or unknown paths.
app.use('/app', express.static(web, { index: false, redirect: false }));
app.use(express.static(web, { index: false, redirect: false }));
await app.listen(Number(env.PORT ?? 8080), env.HOST ?? '127.0.0.1');
