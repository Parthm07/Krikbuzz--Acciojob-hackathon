import { readFileSync } from 'node:fs';
import pg from 'pg';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set. Copy .env.example to .env.');

// Supabase signs its own certificates. Knowing its root lets us check that we really talk to Supabase, over an encrypted link.
const ssl = new URL(url).hostname.endsWith('.supabase.com') ? { ca: readFileSync(new URL('../certs/supabase-ca.crt', import.meta.url), 'utf8') } : undefined;

// The free database allows 15 connections, and an old and a new server run together for a moment on every update.
export const pool = new pg.Pool({ connectionString: url, max: 6, ssl });
// An idle connection dropping must not crash the server; the pool opens a new one.
pool.on('error', (err) => console.error('postgres idle client error:', err.message));
