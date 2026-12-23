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
npm test             # needs the database running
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

## Status

Done: clickable mobile design, database schema, health check, local setup, match engine.
Next: live updates over WebSocket, accounts, predictions, chat and AI.
The mockup runs on made-up data in the browser. It does not use the server yet.
