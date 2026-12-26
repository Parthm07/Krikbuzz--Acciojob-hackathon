import { readFileSync } from 'node:fs';
import pg from 'pg';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set. Copy .env.example to .env.');

// Supabase signs its own certificates. Knowing its root lets us check that we really talk to Supabase, over an encrypted link.
const ssl = new URL(url).hostname.endsWith('.supabase.com') ? { ca: readFileSync(new URL('../certs/supabase-ca.crt', import.meta.url), 'utf8') } : undefined;

// The free database allows 15 connections, and an old and a new server run together for a moment on every update.
// Never wait for ever on a database that has stopped answering. After 10 seconds the work fails, and whoever asked can try again.
const TOO_LONG = 10_000;
export const pool = new pg.Pool({ connectionString: url, max: 6, ssl, connectionTimeoutMillis: TOO_LONG, query_timeout: TOO_LONG, keepAlive: true });
// An idle connection dropping must not crash the server; the pool opens a new one.
pool.on('error', (err) => console.error('postgres idle client error:', err.message));

/** Is the database away, full or too slow? Then nothing is wrong with the request, and it is worth sending again. */
export const databaseAway = (err: Error & { code?: unknown }) =>
  /^(ECONNREFUSED|ECONNRESET|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|08...|53...|57P0[1-3])$/.test(String(err.code))   // network errors, then PostgreSQL's own codes
  || /timeout exceeded when trying to connect|query read timeout|connection terminated|max clients reached/i.test(err.message);
