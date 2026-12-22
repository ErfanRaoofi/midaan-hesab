import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { spawn, type ChildProcess } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Transform, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const fileLimit = 128 * 1024 * 1024;
const prefix = 'hojrehban-backup-';
const passPattern = /^[a-f0-9]{6}(?:-[a-f0-9]{6}){7}$/;
const pathEnv = process.env.PATH;
let busy = false,
  nextAttempt = 0;

export function backupConnection(databaseUrl: string) {
  const url = new URL(databaseUrl);
  // The pilot's TCP URL is used as-is semantically. Fail closed instead of silently dropping TLS/connection options.
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !url.hostname ||
    url.search ||
    url.hash ||
    !/^\/[^/]+$/.test(url.pathname)
  )
    throw new Error('Unsupported backup database configuration');
  return {
    PGHOST: url.hostname.replace(/^\[|\]$/g, ''),
    PGPORT: url.port || '5432',
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGCONNECT_TIMEOUT: '5',
  };
}

function exited(proc: ChildProcess) {
  return new Promise<void>((ok, fail) => {
    proc.once('error', fail);
    proc.once('close', (code) => (code === 0 ? ok() : fail(new Error('Backup utility failed'))));
  });
}

async function makeBackup(
  databaseUrl: string,
  folder: string,
  file: string,
  key: string,
  signal: AbortSignal,
) {
  const conn = backupConnection(databaseUrl);
  const commonEnv = { PATH: pathEnv, HOME: folder, LANG: 'C', LC_ALL: 'C' };
  const pg = spawn(
    'pg_dump',
    [
      '--format=custom',
      '--no-owner',
      '--no-privileges',
      '--no-password',
      '--lock-wait-timeout=5000',
      '--exclude-table-data=midaan_identity.session',
      '--exclude-table-data=*.session_token',
    ],
    {
      env: { ...commonEnv, ...conn },
      stdio: ['ignore', 'pipe', 'ignore'],
      signal,
      killSignal: 'SIGKILL',
    },
  );
  const enc = spawn(
    'gpg',
    [
      '--no-options',
      '--no-autostart',
      '--homedir',
      folder,
      '--batch',
      '--no-tty',
      '--pinentry-mode',
      'loopback',
      '--no-symkey-cache',
      '--passphrase-fd',
      '3',
      '--cipher-algo',
      'AES256',
      '--s2k-mode',
      '3',
      '--s2k-digest-algo',
      'SHA512',
      '--s2k-count',
      '65011712',
      '--compress-algo',
      'none',
      '--output',
      '-',
      '--symmetric',
    ],
    { env: commonEnv, stdio: ['pipe', 'pipe', 'ignore', 'pipe'], signal, killSignal: 'SIGKILL' },
  );
  const pgDone = exited(pg),
    encDone = exited(enc);
  const secret = enc.stdio[3] as Writable;
  const secretDone = new Promise<void>((ok, fail) => {
    secret.once('error', fail);
    secret.end(key + '\n', ok);
  });
  let size = 0;
  const bound = new Transform({
    transform(chunk, _encoding, callback) {
      size += chunk.length;
      callback(size > fileLimit ? new Error('Backup exceeds download size limit') : null, chunk);
    },
  });
  const tasks = [
    pgDone,
    encDone,
    secretDone,
    pipeline(pg.stdout!, enc.stdin!, { signal }),
    pipeline(enc.stdout!, bound, createWriteStream(file, { flags: 'wx', mode: 0o600 }), { signal }),
  ];
  try {
    await Promise.all(tasks);
    if (!size) throw new Error('Empty backup');
  } catch (error) {
    pg.kill('SIGKILL');
    enc.kill('SIGKILL');
    await Promise.allSettled(tasks);
    throw error;
  }
}

export async function downloadDatabaseBackup(opts: {
  enabled: boolean;
  databaseUrl: string;
  request: Request;
  response: Response;
  body: unknown;
  authorize: (password?: unknown) => Promise<string>;
  limit: () => void;
}) {
  const { request, response, body } = opts;
  if (!opts.enabled) throw new ForbiddenException('پشتیبان‌گیری در این محیط فعال نیست.');
  const site = request.get('Sec-Fetch-Site');
  // JSON + required non-simple header + no CORS, in addition to the Strict session cookie.
  if (request.get('X-Midaan-Backup') !== '1' || (site && site !== 'same-origin'))
    throw new ForbiddenException('درخواست پشتیبان معتبر نیست.');
  await opts.authorize();
  opts.limit();
  const fields = body as { password?: unknown; recoveryCode?: unknown } | null;
  const key = fields?.recoveryCode;
  if (
    typeof key !== 'string' ||
    !passPattern.test(key) ||
    typeof fields?.password !== 'string' ||
    !fields.password ||
    fields.password.length > 200
  )
    throw new BadRequestException('رمز ورود و کد بازیابی معتبر لازم است.');
  // Reject unauthorized users before exposing workload or configuration state.
  const actor = await opts.authorize(fields.password);
  if (busy || Date.now() < nextAttempt)
    throw new ConflictException(
      'یک پشتیبان در حال آماده‌شدن است یا تازه گرفته شده. یک دقیقه صبر کنید.',
    );
  busy = true;
  nextAttempt = Date.now() + 60_000;
  let folder: string | undefined;
  const cancel = new AbortController();
  const stop = () => cancel.abort();
  response.once('close', stop);
  const signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(105_000)]);
  try {
    if (response.destroyed) return;
    folder = await mkdtemp(join(tmpdir(), prefix));
    const file = join(folder, 'backup.dump.gpg');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    await makeBackup(opts.databaseUrl, folder, file, key, signal);
    await opts.authorize(); // A closed/expired session must not receive the generated file.
    const info = await stat(file);
    signal.throwIfAborted();
    response.status(200).set({
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="hojrehban-${stamp}.dump.gpg"`,
      'Content-Length': String(info.size),
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Accel-Buffering': 'no',
    });
    await pipeline(createReadStream(file), response, { signal });
    console.info('database backup sent', actor);
  } catch (error) {
    if (response.destroyed || response.headersSent) {
      response.destroy();
      return;
    }
    if (error instanceof HttpException) throw error;
    console.warn('database backup unavailable', actor);
    throw new ServiceUnavailableException(
      'پشتیبان کامل ساخته نشد. دوباره تلاش کنید یا از روش پشتیبان سرور استفاده کنید.',
    );
  } finally {
    response.off('close', stop);
    try {
      if (folder) await rm(folder, { recursive: true, force: true });
    } catch {
      console.warn('database backup temporary cleanup failed');
    } finally {
      busy = false;
    }
  }
}
