import type { Server } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Hub } from './hub.ts';

const PING_MS = 30_000;

/** Reads `since` from a URL. Returns null when it is missing and undefined when it is not a whole number. Below 0 means from the start. */
export function parseSince(value: string | null | undefined): number | null | undefined {
  if (value === null || value === undefined || value === '') return null;
  return /^-?\d{1,9}$/.test(value) ? Math.max(0, Number(value)) : undefined;
}

/** /ws?matchId=<id>&since=<seq> */
export function attachWebSockets(server: Server, hubs: Map<string, Hub>, onError: (err: unknown) => void) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });   // fans only listen here, and say if they are looking

  server.on('upgrade', (req, socket, head) => {
    const refuse = (status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    socket.on('error', () => {});
    const url = URL.parse(req.url ?? '', 'http://localhost');
    if (url?.pathname !== '/ws') return refuse('404 Not Found');
    const hub = hubs.get(url.searchParams.get('matchId') ?? '');
    const since = parseSince(url.searchParams.get('since'));
    if (!hub) return refuse('404 Not Found');
    if (since === undefined) return refuse('400 Bad Request');
    wss.handleUpgrade(req, socket, head, (fan) => {
      wss.emit('connection', fan, req);
      fan.on('message', (data) => { const said = String(data); if (said === 'hidden' || said === 'visible') hub.looking(fan, said === 'visible'); });
      hub.join(fan, socket, since).catch((err) => { onError(err); fan.close(1011); });   // they reconnect and try again
    });
  });

  // Find fans whose phone vanished without closing the connection.
  const alive = new WeakSet<WebSocket>();
  wss.on('connection', (fan) => {
    alive.add(fan);
    fan.on('pong', () => alive.add(fan));
    fan.on('error', () => {});   // 'close' always follows
  });
  const timer = setInterval(() => {
    for (const fan of wss.clients) {
      if (!alive.delete(fan)) fan.terminate();
      else fan.ping();
    }
  }, PING_MS);

  return {
    close: () => {
      clearInterval(timer);
      setTimeout(() => wss.clients.forEach((fan) => fan.terminate()), 1000).unref();
    },
  };
}
