# Krikbuzz Live

A real-time cricket match centre.

- `server/` Fastify API and WebSocket hub (TypeScript, run directly by Node 24+)
- `web/` React app (Vite)
- `mockup/` clickable design, open `index.html` in a browser

## Run it

Needs Node 24+ and Docker.

```sh
npm install
cp .env.example .env
npm run db:up        # Postgres and Redis
npm run dev:server   # http://localhost:3000, applies migrations on start
npm run dev:web      # http://localhost:5173, in a second terminal
```

## Check it

```sh
npm run typecheck
npm test             # needs the database and Redis running
npm run fans -w server -- http://localhost:3000 50 30   # 50 fans for 30 seconds, also works on a live link
```

Add a database change as a new numbered file in `server/migrations/`. Never edit one that has already run.

## Match engine

The `demo` match never stops. Every 2.5 seconds the server:

1. picks what happens (`server/src/simulator.ts`)
2. works out the new score (`server/src/scorer.ts`, no database or timers)
3. saves the ball with the next `seq`, and only then announces it (`server/src/engine.ts`)

- **Restarts:** the server scores the saved balls of the current match again and carries on.
- **Several servers:** a Postgres advisory lock lets one of them bowl. Another takes over if it stops.
- **History:** after 74 matches (about 12 hours) the same deliveries are played again as new matches, with new `seq` numbers. Older balls are deleted, so `since=0` returns about the last 12 hours.
- **DRS:** a reviewed ball is saved with its final decision. The app holds the result back for a moment. Play never pauses.

## Live updates

| Route | Gives |
|---|---|
| `GET /api/matches` | all matches |
| `GET /api/matches/:id` | the scorecard now, its `seq`, and the last 24 balls |
| `GET /api/matches/:id/balls?since=<seq>` | every stored ball after `seq` |
| `/ws?matchId=<id>&since=<seq>` | every ball after `seq`, then live balls as they happen |

- **New fan:** opens the scorecard, then connects with its `seq`. Without `since`, the feed starts from the next live ball.
- **Reconnecting fan:** sends the last `seq` they saw. The server sends the missed balls in batches, and adds the fan to the live list in the same step as the last batch, so no ball is lost or repeated (`server/src/hub.ts`).
- **Several servers:** the one that bowls publishes each ball on Redis. A server that misses a message, or has no Redis, reads the database twice a second instead.
- **Slow fans:** a connection with too much data waiting is dropped. The app reconnects and catches up.

## Status

Done: clickable mobile design, database schema, health check, local setup, match engine, live updates over WebSocket.
Next: deployment, accounts, predictions, chat and AI.
The mockup runs on made-up data in the browser. It does not use the server yet.
