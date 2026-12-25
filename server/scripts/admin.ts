/** Makes an account an admin, or a fan again: npm run admin -w server -- name@example.com [fan] */
import { pool } from '../src/db.ts';

const [email, role = 'admin'] = process.argv.slice(2);
if (!email || !['admin', 'fan'].includes(role)) throw new Error('Use: npm run admin -w server -- name@example.com [fan]');
const { rowCount } = await pool.query('UPDATE users SET role = $2 WHERE lower(email) = lower($1)', [email, role]);
console.log(rowCount ? `Done. This account is now: ${role}` : 'No account has this email. Sign up in the app first.');
await pool.end();
