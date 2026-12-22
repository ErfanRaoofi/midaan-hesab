import pg from 'pg';
import { Tenancy } from './tenancy.js';

const env = process.env;
if (!env.DATABASE_URL) throw Error('DATABASE_URL is required');
export const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  connectionTimeoutMillis: 4000,
  max: 12,
});
export const secure = env.COOKIE_SECURE === '1';
export const pilot = env.MIDAAN_PILOT === '1';
if (pilot && !secure)
  throw Error('Pilot mode requires COOKIE_SECURE=1 and a trusted HTTPS endpoint');
export const tenant = new Tenancy(pool, pilot);
