# Architecture

One Node server gives the app, the API and the WebSocket. PostgreSQL holds everything that matters. Redis is only needed with more than one server.

## Diagram

```mermaid
flowchart TB
  subgraph Phone
    App[React app]
    SW[Service worker<br/>offline files, alerts]
    Saved[(Match saved on the phone)]
  end
  subgraph Server["Node server (one or more)"]
    API[Fastify API<br/>auth, predictions, chat, ask]
    Hub[Hub<br/>every stored ball in memory]
    Engine[Match engine<br/>one server holds the lock]
    Writer[AI commentary<br/>written before the ball]
    Query[Query process<br/>read only, no keys]
  end
  DB[(PostgreSQL)]
  Redis[(Redis pub/sub)]
  LLM[Groq, Gemini]
  Push[Browser push services]

  App <-->|"/ws?matchId&since"| Hub
  App -->|HTTP| API
  App --- Saved
  Engine -->|1. save| DB
  Engine -->|2. announce| Hub
  Engine -->|2. announce| Redis
  Redis --> Hub
  Hub -.->|safety net: read what was missed| DB
  API --> DB
  API --> Query
  API -->|Ask, moderation| LLM
  Writer <--> LLM
  Writer --> Engine
  Engine -->|wicket| Push --> SW
```

## The path of one ball

1. The engine (`server/src/engine.ts`) decides balls 70 ahead, almost 3 minutes, so AI has time to write about them. A prediction for the next over is locked by saved balls, and planned balls are never sent to anyone.
2. Every 2.5 seconds it takes the next one and **saves it first**, with the next `seq`. If its AI line is not ready, the saved or plain line is used. Nothing waits for AI.
3. Only then is it announced: to the hub on this server, and through Redis to the hubs on others.
4. The hub (`server/src/hub.ts`) turns it into JSON once and sends the same text to every fan.
5. At the end of an over the predictions are scored, and the new table is sent out.

### How a reconnecting fan gets the missed balls

The app remembers the last `seq` it showed and connects with `since=<seq>`. The hub sends the balls after it from memory, up to 500 at a time. The step that sends the last batch also adds the fan to the live list. JavaScript does nothing else in between, so no ball can slip through and none is sent twice. If the server itself missed a ball, it sees the gap in `seq` and reads the database.

### How AI is kept from inventing stats

- **Ask:** the AI never sees the match data. It writes a query and a sentence with gaps. Code runs the query on a read-only copy of this match and fills the gaps. A number the AI typed itself, or a player nobody asked about, is rejected.
- **Commentary:** the AI gets a plain description of one ball. Code compares the line with that ball (runs, dismissal, names, shot, position). A wrong line is not used.
- **Summaries:** code counts the figures and picks the highlights. The AI only words them, and every number must stand next to the right player.

## Data model

```mermaid
erDiagram
  users ||--o{ sessions : "signed in phones"
  users ||--o{ predictions : makes
  users ||--o{ chat_messages : writes
  matches ||--o{ balls : has
  matches ||--o{ predictions : "is about"
  matches ||--o{ chat_messages : has
  matches ||--o{ alerts : "phones to tell"
  users { uuid id PK
    text email "unique, any letter case"
    text password_hash "argon2id"
    text role "fan or admin" }
  sessions { bytea token_hash PK "never the token"
    uuid user_id FK
    timestamptz expires_at }
  matches { text id PK "demo"
    text name }
  balls { text match_id PK
    int seq PK "never resets"
    int run "which playing of the match"
    int innings
    int over
    int ball
    bool is_legal "false for wides and no-balls"
    int runs_bat
    int extras
    text wicket
    int total_runs
    text commentary
    jsonb detail "length, line, shot, fielder" }
  predictions { bigint id PK
    uuid user_id FK
    int run
    int innings
    int over
    text bucket "0-5, 6-10 or 11+"
    int points "empty until the over ends" }
  chat_messages { bigint id PK
    uuid user_id FK
    text text }
  alerts { text endpoint PK
    timestamptz until "one hour" }
```

Two more tables stand alone: `library` (matches written in advance) and `alert_keys` (the key pair for alerts).

The database itself guards the rules that matter:

- `PRIMARY KEY (match_id, seq)`: a `seq` cannot be used twice.
- `UNIQUE (match_id, run, innings, over, user_id)`: one prediction per fan per over, even for ten taps at once.
- `demo` never ends. `seq` keeps growing, and `run` says which match it is.
- The scorecard is not stored. It is worked out from the balls (`scorer.ts`), so the two cannot disagree.

## Trade-offs

| Choice | Why | What it costs |
|---|---|---|
| Save a ball, then announce it | A fan can never see a ball that a replay does not have | Each ball waits for one database write |
| The last 3,000 balls in memory (about 2 hours) | A replay needs no database, even when everyone reconnects at once | Memory on each server. A fan away for longer gets the scorecard again, not every ball |
| Plain `ws`, not Socket.IO | The contract is a plain WebSocket, and every ball is made into JSON once for all fans | We wrote reconnect and replay ourselves. A network that blocks WebSocket gets no live balls |
| A PostgreSQL lock picks the server that bowls | No extra service, and it is freed by itself if that server dies | Needs a session connection, so not Supabase's transaction pooler |
| Redis pub/sub, with the database as the safety net | Fast, and a lost message is found by its `seq` | Without Redis, other servers are up to half a second behind |
| Commentary written before the ball | It arrives together with the ball | Decided balls exist early, so they must stay on the server |
| About 70% new AI lines, the rest saved ones | Fits the free AI limits | Some plain balls repeat a line in a later match |
| AI writes a query for Ask, not the answer | Open questions work, and no number can be invented | A query can fail. Then Ask refuses |
| Chat stays open when no AI answers | A broken AI does not stop the chat | For that time only the word list guards it |
| Sign in tokens are kept in the database, not JWT | Signing out works at once | One small read per request |
| Free hosting | No cost | One small server, and 5 GB of traffic a month |

## What breaks first at 100,000 fans

These are calculations, not a load test. What was measured on the live link is 50 fans: every ball in order, with 0.21 seconds between the first and the last fan.

1. **Sending, on the one server.** 100,000 fans every 2.5 seconds is 40,000 messages a second. At about 740 bytes each that is about 30 MB a second, from one process on a small free server. The free 5 GB would be gone in about 3 minutes.
2. **Chat.** Each message goes to every fan. 10 messages a second would be a million sends a second, much more than the balls.
3. **Predictions.** An over lasts about 15 seconds. If everyone picks, that is over 6,000 writes a second, through 6 database connections.
4. **Everybody coming back at once** after a cut. Replays come from memory and phones wait a random time, but the new connections alone are heavy.

What we would do, in this order:

1. **More servers behind a load balancer.** This is built: Redis carries balls, chat and the table, any server can replay, and only one bowls. Tests cover two servers. The live link runs one.
2. **Smaller messages:** compress each ball once and send the same bytes to all, and send the long commentary apart from the score.
3. **Chat rooms** of a few thousand fans, or a sample of messages for each fan.
4. **Predictions through a queue**, written in groups of hundreds, with the table counted every few seconds.
5. **App files and old overs from a CDN**, so the servers only do live work.
