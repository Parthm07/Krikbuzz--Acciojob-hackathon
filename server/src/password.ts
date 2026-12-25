import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';

// Argon2id with the settings OWASP recommends. Slow on purpose, so a stolen hash cannot be guessed quickly.
const MEMORY_KB = 19_456, PASSES = 2;

/** Runs on another thread, so it never holds up a ball. */
const derive = (password: string, salt: Buffer, memory: number, passes: number) => new Promise<Buffer>((resolve, reject) => {
  argon2('argon2id', { message: password.normalize('NFKC'), nonce: salt, memory, passes, parallelism: 1, tagLength: 32 }, (err, hash) => (err ? reject(err) : resolve(hash)));
});

/** The settings are saved with the hash, so old passwords still work if the settings change. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return ['argon2id', MEMORY_KB, PASSES, salt.toString('base64'), (await derive(password, salt, MEMORY_KB, PASSES)).toString('base64')].join('$');
}

export async function checkPassword(password: string, saved: string): Promise<boolean> {
  const [, memory, passes, salt, hash] = saved.split('$');
  return timingSafeEqual(await derive(password, Buffer.from(salt!, 'base64'), Number(memory), Number(passes)), Buffer.from(hash!, 'base64'));
}
