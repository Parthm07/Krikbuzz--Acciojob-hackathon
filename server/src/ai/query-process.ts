/**
 * Runs one query from the AI, in a process of its own. It holds only the match tables it is sent: no users, no passwords, no keys, no files.
 * The parent stops this process if a query takes too long.
 */
import { constants, DatabaseSync } from 'node:sqlite';
import type { Table } from './tables.ts';

const { SQLITE_OK, SQLITE_DENY, SQLITE_SELECT, SQLITE_READ, SQLITE_FUNCTION } = constants;
const MEMORY = 32 * 1024 * 1024;   // a match needs less than 1 MB

process.on('message', ({ tables, sql }: { tables: Table[]; sql: string }) => {
  const db = new DatabaseSync(':memory:', { limits: { length: 100_000 } });   // the longest text it may make
  try {
    db.exec(`PRAGMA hard_heap_limit = ${MEMORY}`);   // a fan can talk the AI into a query that fills the memory, and the whole server would go down with it
    for (const { name, columns, rows } of tables) {
      db.exec(`CREATE TABLE ${name} (${columns.join(', ')})`);
      const insert = db.prepare(`INSERT INTO ${name} VALUES (${columns.map(() => '?').join()})`);
      for (const row of rows) insert.run(...row);
    }
    // From here on the database can only be read.
    db.setAuthorizer((action) => ([SQLITE_SELECT, SQLITE_READ, SQLITE_FUNCTION].includes(action) ? SQLITE_OK : SQLITE_DENY));
    const rows = [];
    for (const row of db.prepare(sql).iterate()) if (rows.push(row) === 300) break;   // a match has about 240 balls
    process.send!({ rows });
  } catch (err) {
    process.send!({ error: String((err as Error).message) });
  } finally {
    db.close();
  }
});
