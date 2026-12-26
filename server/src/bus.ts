import { createClient } from 'redis';
import type { SavedBall } from './balls.ts';
import type { ChatMessage } from './chat.ts';
import type { TableNews } from './predictions.ts';

/** What fans are told over WebSocket. */
export type Message = SavedBall | News;
/** Anything that is not a ball. */
export type News = TableNews | ChatMessage;

/** Tells the other servers about each new ball, leaderboard and chat message. */
export interface Bus {
  ready: () => boolean;
  publish: (matchId: string, message: Message) => void;
  subscribe: (matchId: string, onMessage: (message: Message) => void) => void;
  close: () => void;
}

/** With one server there is nobody to tell. Hubs also read the database, so a server on its own still sees every ball. */
export const noBus: Bus = { ready: () => false, publish: () => {}, subscribe: () => {}, close: () => {} };

export function redisBus(url: string, onError: (err: unknown) => void): Bus {
  // Never queue balls while Redis is away: hubs read what they missed from the database.
  const pub = createClient({ url, disableOfflineQueue: true });
  const sub = createClient({ url });   // a subscribed connection cannot send other commands
  for (const client of [pub, sub]) {
    client.on('error', onError);
    client.connect().catch(onError);   // it keeps trying to reconnect, and subscribes again by itself
  }
  const channel = (matchId: string) => `balls:${matchId}`;
  return {
    ready: () => sub.isReady,
    publish: (matchId, message) => { pub.publish(channel(matchId), JSON.stringify(message)).catch(onError); },
    subscribe: (matchId, onMessage) => { sub.subscribe(channel(matchId), (text) => onMessage(JSON.parse(text) as Message)).catch(onError); },
    close: () => { pub.destroy(); sub.destroy(); },
  };
}
