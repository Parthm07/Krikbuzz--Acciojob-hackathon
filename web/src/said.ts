export interface Message { id: number; mine?: boolean; text: string; failed?: boolean; waiting?: boolean }

/** The last 10 messages go with a question, so "what about his strike rate?" is understood. */
export const lastSaid = (messages: Message[]) => messages.filter((m) => !m.failed && !m.waiting).slice(-10).map((m) => ({ from: m.mine ? 'fan' : 'app', text: m.text.slice(0, 300) }));
