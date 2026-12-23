import { createClient } from 'redis';
import type { SavedBall } from './balls.ts';

/** Tells the other servers about each new ball. */
export interface Bus {
  ready: () => boolean;
  publish: (matchId: string, ball: SavedBall) => void;
  subscribe: (matchId: string, onBall: (ball: SavedBall) => void) => void;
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
    publish: (matchId, ball) => { pub.publish(channel(matchId), JSON.stringify(ball)).catch(onError); },
    subscribe: (matchId, onBall) => { sub.subscribe(channel(matchId), (message) => onBall(JSON.parse(message) as SavedBall)).catch(onError); },
    close: () => { pub.destroy(); sub.destroy(); },
  };
}
