/** Asks a language model for JSON. Tries each configured provider in turn, so one hitting its free limit does not stop a feature. */
export interface Provider { name: string; url: string; model: string; key?: string; extra?: Record<string, unknown> }
export interface Request { system: string; user: string; schema: Record<string, unknown>; maxTokens?: number; timeoutMs?: number; temperature?: number }
export type Ask = <T>(request: Request) => Promise<T>;

const GROQ = 'https://api.groq.com/openai/v1';

export function providersFromEnv(env: NodeJS.ProcessEnv = process.env): Provider[] {
  const list: Provider[] = [];
  if (env.GROQ_API_KEY) {
    // First, because it answers fastest and fans are waiting. Each Groq model has its own daily limit.
    for (const model of ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']) list.push({ name: `groq ${model}`, url: GROQ, model, key: env.GROQ_API_KEY, extra: { reasoning_effort: 'low' } });
  }
  if (env.GEMINI_API_KEY) {
    // Google is sometimes too busy for one model but not the other. 3.1 is first because its commentary sounds more alive.
    for (const model of ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite']) list.push({ name: model, url: 'https://generativelanguage.googleapis.com/v1beta/openai', model, key: env.GEMINI_API_KEY });
  }
  if (env.OLLAMA_MODEL) list.push({ name: 'ollama', url: `${env.OLLAMA_URL || 'http://127.0.0.1:11434'}/v1`, model: env.OLLAMA_MODEL, extra: { reasoning_effort: 'none' } });
  return list;
}

export class AiUnavailable extends Error {}

export function createAsk(providers: Provider[], onError: (err: unknown) => void = () => {}): Ask {
  const restUntil = new Map<Provider, number>();   // providers that failed are left alone for a while

  return async <T>({ system, user, schema, maxTokens = 400, timeoutMs = 8000, temperature = 0.6 }: Request): Promise<T> => {
    for (const p of providers) {
      if ((restUntil.get(p) ?? 0) > Date.now()) continue;
      try {
        const res = await fetch(`${p.url}/chat/completions`, {
          method: 'POST',
          signal: AbortSignal.timeout(timeoutMs),
          headers: { 'content-type': 'application/json', ...(p.key ? { authorization: `Bearer ${p.key}` } : {}) },
          body: JSON.stringify({
            model: p.model,
            messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
            max_tokens: maxTokens,
            temperature,
            response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema } },
            ...p.extra,
          }),
        });
        if (!res.ok) {
          const wait = Number(res.headers.get('retry-after')) || 60;
          restUntil.set(p, Date.now() + Math.min(wait, 3600) * 1000);
          throw new Error(`${p.name} answered ${res.status}`);
        }
        const body = await res.json() as { choices?: { message?: { content?: string } }[] };
        return JSON.parse(body.choices?.[0]?.message?.content ?? '') as T;
      } catch (err) {
        if (providers.length > 1 && !(err instanceof SyntaxError)) restUntil.set(p, Math.max(restUntil.get(p) ?? 0, Date.now() + 30_000));
        onError(err);   // try the next provider
      }
    }
    throw new AiUnavailable('No AI provider could answer');
  };
}
