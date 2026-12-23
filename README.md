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

## Status

Done: clickable mobile design, database schema, health check, local setup.
Next: match engine, then live updates over WebSocket, accounts, predictions, chat and AI.
The mockup runs on made-up data in the browser. It does not use the server yet.
