import pg from 'pg';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set. Copy .env.example to .env.');

export const pool = new pg.Pool({ connectionString: url, max: 10 });
// An idle connection dropping must not crash the server; the pool opens a new one.
pool.on('error', (err) => console.error('postgres idle client error:', err.message));
