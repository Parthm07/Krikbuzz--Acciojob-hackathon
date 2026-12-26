import { fork, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { Table } from './tables.ts';

export type Row = Record<string, string | number | null>;
/** The query itself is wrong. The message is safe to show to the AI. */
export class QueryError extends Error {}

const FILE = fileURLToPath(new URL('./query-process.ts', import.meta.url));
const LIMIT_MS = 2000;
let child: ChildProcess | null = null;
let last: Promise<unknown> = Promise.resolve();

function start() {
  const c = fork(FILE, { env: {}, execArgv: ['--max-old-space-size=64'], serialization: 'advanced', stdio: 'ignore' });   // no environment, so no keys
  c.unref();
  c.channel?.unref();   // it must not keep the server open
  c.once('exit', () => { if (child === c) child = null; });
  return c;
}

/** Runs a query on these tables only. Queries wait for each other, so a flood of them cannot fill the memory. */
export function runQuery(tables: Table[], sql: string): Promise<Row[]> {
  const run = () => new Promise<Row[]>((resolve, reject) => {
    const c = child ??= start();
    const done = (then: () => void) => { clearTimeout(timer); c.off('message', onMessage); c.off('exit', onExit); then(); };
    const onMessage = (reply: { rows?: Row[]; error?: string }) => done(() => (reply.rows ? resolve(reply.rows) : reject(new QueryError(reply.error))));
    const onExit = () => done(() => reject(new QueryError('The query was stopped')));
    const timer = setTimeout(() => done(() => { c.kill(); if (child === c) child = null; reject(new QueryError('The query took too long')); }), LIMIT_MS);
    c.on('message', onMessage);
    c.on('exit', onExit);
    c.send({ tables, sql });
  });
  const result = last.then(run);
  last = result.catch(() => {});
  return result;
}
