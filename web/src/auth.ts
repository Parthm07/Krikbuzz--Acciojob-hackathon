import { useSyncExternalStore } from 'react';
import type { User } from '../../server/src/auth.ts';

export type { User };
interface Session { token: string; user: User }
const KEY = 'session';
const listeners = new Set<() => void>();
let session: Session | null = null;
try { session = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Session | null; } catch { /* private mode: signed in until the page is closed */ }

function save(next: Session | null) {
  session = next;
  try { if (next) localStorage.setItem(KEY, JSON.stringify(next)); else localStorage.removeItem(KEY); } catch { /* as above */ }
  listeners.forEach((l) => l());
}

/** Calls the server with the token. A problem is thrown as an Error whose message can be shown to the fan. status is the answer's code, or none without an answer. */
export async function api<T>(path: string, body?: object, wait = 15_000): Promise<T> {
  const used = session?.token;
  let res: Response, answer: { error?: string };
  try {
    res = await fetch(path, {
      headers: { ...(body && { 'content-type': 'application/json' }), ...(used && { authorization: `Bearer ${used}` }) },
      ...(body && { method: 'POST', body: JSON.stringify(body) }), signal: AbortSignal.timeout(wait),
    });
    answer = res.status === 204 ? {} : await res.json() as typeof answer;
  } catch { throw new Error('Could not reach the server. Please try again.'); }
  if (res.status === 401 && used && session?.token === used) save(null);   // the token has expired
  if (!res.ok) throw Object.assign(new Error(answer.error ?? 'Something went wrong. Please try again.'), { status: res.status });
  return answer as T;
}

export async function signIn(details: { email: string; password: string; name?: string }) {
  save(await api<Session>(`/api/auth/${details.name === undefined ? 'login' : 'signup'}`, details));
}
export function signOut() {
  void api('/api/auth/logout', {}).catch(() => {});   // the token is already read, so the phone need not wait
  save(null);
}
/** Asks the server who we are, in case the token has expired since the last visit. */
export const checkSession = () => {
  const { token } = session ?? {};
  if (token) api<{ user: User }>('/api/auth/me').then(({ user }) => { if (session?.token === token) save({ token, user }); }, () => {});
};

export const useUser = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => session)?.user ?? null;
