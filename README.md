# Krikbuzz Live

A real-time cricket match centre: live score, ball by ball AI commentary, predictions, chat and "Ask the match".

**Live link: https://krikbuzz-live-sjqt.onrender.com/** (no sign in needed for the score and scorecard)

How it is built, the data model and the trade-offs: [ARCHITECTURE.md](ARCHITECTURE.md)


- `server/` Fastify API and WebSocket hub (TypeScript, run directly by Node 24.10+)
- `web/` React app (Vite)
- `mockup/` clickable design, open `index.html` in a browser

## Run it

Needs Node 24.10+ and Docker.

```sh
npm install
cp .env.example .env
npm run db:up        # Postgres and Redis
npm run dev:server   # http://localhost:3000, applies migrations on start
npm run dev:web      # http://localhost:5173, in a second terminal
```

AI is optional. Without `GEMINI_API_KEY` or `GROQ_API_KEY` in `.env` the match runs with plain lines, and Ask still answers the usual questions. `.env.example` explains every setting.

## Test logins

For the live link. They are shared and only for testing.

| Role | Email | Password |
|---|---|---|
| Fan | `fan@krikbuzz.test` | `cover-drive-7889-4513` |
| Admin | `admin@krikbuzz.test` | `third-umpire-4305-4249` |

- An admin can do one thing more than a fan: bowl the next 1 to 6 balls right away. There is no button for it:

  ```sh
  LIVE=https://krikbuzz-live-sjqt.onrender.com
  TOKEN=$(curl -s $LIVE/api/auth/login -H 'content-type: application/json' -d '{"email":"admin@krikbuzz.test","password":"third-umpire-4305-4249"}' | sed 's/.*"token":"\([^"]*\)".*/\1/')
  curl -X POST $LIVE/api/matches/demo/simulate -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"balls":3}'
  ```

  With the fan's login the same call gives 403.
- Two people on one login share its predictions, so for your own picks tap **Sign in**, then **Create account**. No email is sent, so any address works.
- **On your own computer:** create an account in the app, then `npm run admin -w server -- name@example.com` makes it an admin.

## Feature status

| | Requirement | Status |
|---|---|---|
| M1 | Sign up, log in, fan and admin roles on the server | Done |
| M2 | Every ball stored with a `seq`, correct scorecard | Done |
| M3 | Every ball to every fan within 1 second, replay after a reconnect | Done. 50 fans tested on the live link |
| M4 | Predictions: lock, one per over, 10 and 3 points, live leaderboard | Done |
| M5 | Live chat, 5 messages in 10 seconds, abuse gets 422 | Done |
| M6 | AI commentary for every ball, Ask the match | Done |
| M7 | Mobile layout, loading, empty and error states, keyboard and screen reader basics | Done. Phone layout first. From 1000 px wide the match stays on the left and the other tabs open beside it |
| G1 | Two servers with Redis | Built and tested. The live link runs one server |
| G2 | AI innings summary with 3 highlights | Done |
| Bonus | Wicket notifications, offline scorecard, voice Ask | Done |
| Extra | Google sign in | Not built |

## Check it

```sh
npm run typecheck
npm test             # needs the database and Redis running
npm run fans -w server -- http://localhost:3000 50 30   # 50 fans for 30 seconds, also works on a live link
npm run check -w server -- http://localhost:3000         # every address in the problem statement, also on a live link
```

Safety, each point checked by a test:

- **Every protected address** asks for sign in, and the server reads the role from the database, never from the phone.
- **Security headers** (`server/src/app.ts`): only our own code may run on the page, and no other site can show it inside itself.
- **Messy input:** capital letters, `+` emails, invisible characters, scripts typed as text and SQL typed as a password do no harm.
- **Queries written by AI** can only read this match, and are stopped after 2 seconds or 32 MB (`ai/query-process.ts`), so nobody can talk the AI into crashing the server.
- **Many taps at once** make one account and one prediction.

GitHub runs all of this on every push (`.github/workflows/ci.yml`), with its own empty database.

Add a database change as a new numbered file in `server/migrations/`. Never edit one that has already run.

## Match engine

The `demo` match never stops. Every 2.5 seconds the server:

1. picks what happens (`server/src/simulator.ts`)
2. works out the new score (`server/src/scorer.ts`, no database or timers)
3. saves the ball with the next `seq`, and only then announces it (`server/src/engine.ts`)

- **Restarts:** the server scores the saved balls of the current match again and carries on.
- **Several servers:** a Postgres advisory lock lets one of them bowl. Another takes over if it stops.
- **Library:** matches are played in advance with backup commentary, then bowled live one ball at a time. After the last one they start again as new matches, with new `seq` numbers. Without a library the server makes up each ball as it goes.
- **History:** the last 12 matches (about 2 hours) are kept, so `since=0` returns about 3,000 balls and not a huge list. An app that was away for longer loads the scorecard again.
- **DRS:** a reviewed ball is saved with its final decision. The app holds the result back for a moment. Play never pauses.

## AI

All three features use `server/src/ai/llm.ts`, which tries Groq (fastest), then Gemini, then a model on this computer if one is set up. If one is over its free limit, the next one is used.

**Commentary** (`ai/commentary.ts`, `ai/live.ts`) is written during the match. The engine decides balls almost three minutes ahead, so AI can never delay the feed. If a line is not ready, or the free limit is used up, the ball uses the line saved in the library. Free limits count requests, so:

- **At least 70% new, the rest saved:** of every 50 balls, one request covers the 40 that matter most, and about 36 pass the checks: wickets, fours, sixes, reviews, ends of overs and close finishes. Plain dots and singles use their saved line, which AI wrote earlier from the data of the same ball.
- **The library gets better:** each line written live is saved in PostgreSQL (`keepLines` in `library.ts`) and used when that match is played again.
- **Nobody looking, no AI:** the app sends `hidden` or `visible` over its WebSocket when it leaves or returns to the screen. With every app hidden, only saved lines are used. Balls are still sent.

How each line is made

- **Every ball** gets a catchy headline of a few words and one or two short sentences (`headline` and `commentary`). The app makes the key facts bold. The speed of the ball is left out, because the score card shows it.
- **Match story** (`ai/story.ts`): code counts true facts from the balls so far, such as runs still needed, dots in a row, back-to-back boundaries or a partnership, and picks one of nine moods (powerplay, building, pressure, charge, death, tense, desperate, cruising, last over). So a single in the last over sounds different from one in over 9, and the AI never has to work out the state of the match.
- **Nine styles** (`ai/styles.ts`): code picks one that suits the ball and has not been used in this over yet, so a wicket never gets a joke and an over does not sound the same twice. In the app only special balls (a wicket, four, six, DRS review, 50 or 100) show their headline. The rest are plain text.
- **One true fact** (`ai/facts.ts`): after about half of the lines, code adds a figure it counted itself, such as `Rao has 34 off 22 now.` or `Pune need 48 from 36 balls.` AI has no part in it, so it cannot be wrong. Milestones, wickets and the runs needed after an over come first, a smaller one comes at most every second ball, and nothing the line already says is repeated.
- **Teams** (`teams.ts`): each of the 74 stored matches has two teams of its own, 148 names in all. The two squads of players stay the same.
- **Opening:** the ground, pitch, weather and toss are saved with ball 1 (`conditions.ts`). AI turns them into the opening, and Ask can answer about them.
- **Innings summary** (`ai/summary.ts`): when an innings ends, code counts it and picks three highlights (the top scorer, the best bowler, and the biggest partnership or over). AI tells the story and each highlight in its own words. Code then checks that every number stands next to the right player and that nobody has won too early. A highlight that fails keeps its plain sentence, and so does the story after three tries. It is sent with the last ball of the innings and shown in the feed and on the scorecard.
- **Match wrap** (`ai/wrap.ts`): code counts the result, both scores, the best batter and bowler of each innings, the winner's biggest over and the player of the match (the same points as Ask). AI tells it as a story, which is sent with the last ball. The next match starts on time, and the wrap stays in the feed below it.
- **Checks:** the AI is given only a plain description of the ball and its story, and code compares every line with it. A wrong number, player, shot, position or result, or something we do not know, such as crowd noise, is rejected and asked for again. So is a line that reads like a report, a no-ball told as "no run", or boundaries by two batters given to one of them.


```
npm run library -w server -- 74        # write commentary for 74 matches. Stop and carry on at any time
npm run library -w server -- upload    # put them in the database in DATABASE_URL
npm run polish -w server -- 10         # have AI rewrite the plain saved lines of the next 10 matches
```

The library is not in Git, because it holds the results of matches that fans will predict.

**Ask the match** (`ai/ask.ts`, `POST /api/matches/:id/ask`)

1. The AI is told how the tables are laid out (`ai/tables.ts`) and the names of the two teams and their players, never what is in the tables. It returns a query and a sentence with gaps, such as `{player} has {runs} runs`.
2. The query runs in a process of its own (`ai/query-process.ts`) on an in-memory copy of this match only. It can only read, holds no users or keys, and is stopped after 2 seconds.
3. Code fills the gaps from the rows. The AI never sees or writes a number. One row becomes a sentence. Several become a heading and a list, grouped by innings.

**The pitch and kinds of ball:** each pitch has its advice saved with it (`conditions.ts`), and code adds how that kind of ball has really done in this match. "How many yorkers and good length balls has Rao played?" is counted by code, without AI (`ai/ball-counts.ts`), but only when it understands every word. Otherwise the AI gets the question.

Memory: the app keeps the Ask chat of this match on the phone and sends the last 10 messages with a question. The server passes them to the AI only when the question leans on them, such as "what about his strike rate?" (`leansOn`). They only tell the AI who is meant: every figure is still counted again from the balls. A new match starts an empty chat.

Guardrails: predictions and abuse are refused before the AI is asked. A sentence with its own numbers, a player the question did not name, or a result written into the query is rejected. The AI gets one chance to fix a mistake, then the question is refused. Mistakes are logged. Usual questions need no AI, others need it once, and each person can ask 15 a minute.

"Best player" goes by points: runs, 1 per four, 2 per six, 25 per wicket and 10 per catch.

**Voice** (`web/src/voice.ts`): tap the mic, ask in English or Hinglish, and the answer is shown and read aloud. The browser turns speech into text and text into speech, so the server gets the same request as for a typed question, and voice uses no AI limit. Of the browser's five guesses, the one that names a player or team of this match is used. The reading voice belongs to the phone or browser too: `speaker.ts` takes the best English one it has, and a button in Ask changes it. The mic shows only in browsers that can listen, such as Chrome, Edge and Safari.

**Moderation** (`ai/moderation.ts`) checks every chat message before anyone sees it.

- A word list blocks clear abuse in English and Hinglish at once, including spellings like `f.u.c.k`.
- The AI judges the rest. Only the message is sent, never the name.
- If no AI can be reached, the word list decides alone, so chat keeps working.
- The word list also checks names at sign up, because everyone sees them.

## Accounts

| Route | Does |
|---|---|
| `POST /api/auth/signup` `{email, password, name}` | makes a fan and gives `{token, user}` |
| `POST /api/auth/login` `{email, password}` | gives `{token, user}` |
| `GET /api/auth/me` | the user the token belongs to |
| `POST /api/auth/logout` | ends the token |
| `POST /api/matches/:id/simulate` `{balls}` | admin only: bowls the next 1 to 6 balls right away |

Send the token as `Authorization: Bearer <token>`.

- **Passwords** are hashed with argon2id (`password.ts`), on another thread so a ball is never late.
- **Tokens** are 32 random bytes that last 30 days. The database holds only their hash, and signing out ends one at once.
- **Roles** are read from the database on every request (`auth.ts`). Sign up always makes a fan. Someone with the database makes an admin: `npm run admin -w server -- name@example.com`
- **Guessing:** 10 wrong passwords for one account from one address, then a 15 minute wait. A wrong password and an unknown email give the same answer.

## Predictions

| Route | Does |
|---|---|
| `POST /api/matches/:id/predictions` `{innings, over, bucket}` | saves a pick for the next over. 201, or 409 when the over has started or you have picked already |
| `GET /api/matches/:id/predictions` | your picks with their points, and how all fans picked once you have |
| `GET /api/matches/:id/leaderboard` | the top 50 of the match. With a token also `me`, wherever you stand |

- **Rules** (`over-rules.ts`) are shared by the server and the app. The next over opens while the current one is bowled and locks on its first ball, wides included. After an innings it is over 1 of the next one.
- **Locking** is part of the insert itself: it saves nothing if the over already has a ball in the database. A unique key allows one pick per fan per over, even for taps at the same moment.
- **Scoring** (`predictions.ts`) runs when an over ends, as one statement that gives points to every ended over without any. It is safe to repeat, so a restart loses nothing. 10 for the right bucket, 3 for the one beside it. An over cut short counts as it stands, and one that is never bowled gives nothing.
- **Leaderboard:** each match has its own. The new table is sent to every fan over WebSocket as `"type": "leaderboard"`. The API keeps giving the last match's table until the first over of the new one is scored, but the app shows points, right picks, rank and table from zero as soon as a new match starts.

## Chat

| Route | Does |
|---|---|
| `POST /api/matches/:id/chat` `{text}` | sends a message. 201, 422 when it is blocked, 429 when sent too fast |
| `GET /api/matches/:id/chat` | the newest 50 messages |

- **Order of the checks** (`chat.ts`): signed in, a real message of up to 500 characters, the limit, then moderation. Only then is it saved, and only a saved message is sent out.
- **Live:** every fan gets it over WebSocket as `"type": "chat"`, on other servers through Redis. After a reconnect the app reads the newest messages again, so none is missing.
- **Limit:** 5 messages in 10 seconds for each fan. Blocked messages count, so nobody can use up the free AI limit. The database counts too, so using two servers does not double it.

## Live updates

| Route | Gives |
|---|---|
| `GET /api/matches` | all matches |
| `GET /api/matches/:id` | the full scorecard now (every batter, bowler and fall of wicket), its `seq`, and the last 24 balls. The app then reads the earlier overs of the match, which it shows as one line each |
| `GET /api/matches/:id/balls?since=<seq>` | every stored ball after `seq` |
| `/ws?matchId=<id>&since=<seq>` | every ball after `seq`, then live balls as they happen, chat messages, and the leaderboard after each scored over |

- **New fan:** opens the scorecard, then connects with its `seq`. Without `since`, the feed starts from the next live ball.
- **Reconnecting fan:** sends the last `seq` they saw. The server sends the missed balls in batches, and adds the fan to the live list in the same step as the last batch, so no ball is lost or repeated (`server/src/hub.ts`).
- **Several servers:** the one that bowls publishes each ball on Redis. A server that misses a message, or has no Redis, reads the database twice a second instead. The one that bowls has every ball already, so it does not ask. That matters on free plans with 5 GB of traffic a month.
- **Everyone cut off at once**, as in an update: each phone waits a random time before it connects again, and longer each time (`retryIn` in `web/src/feed.ts`), so they do not all come back in the same moment.
- **Slow database:** nothing waits longer than 10 seconds for it. The fan gets a 503 that says to try again, and the match carries on from the last saved ball (`server/src/db.ts`).
- **Repeat visits:** a browser keeps the app's code for good, because its file name changes with every update.
- **Slow fans:** a connection with too much data waiting is dropped. The app reconnects and catches up.

## Without internet, and wicket alerts

- **Offline scorecard:** a service worker (`web/public/sw.js`) keeps the app's files on the phone, and the app saves the match every 10 seconds (`web/src/saved.ts`). Without internet it opens on that match, says how old it is, and goes live again by itself. With internet the newest version always opens.
- **Wicket alerts** (`server/src/alerts.ts`): tap the bell, or "Turn on" in the popup that is shown once per phone. No account is needed. The browser gives the server a private address for that phone, and each wicket is sent there after the ball has gone out, even when the app is closed. Alerts end an hour after the app was last open, because the demo match never ends. Only the real push services are accepted as addresses, and the server's keys are made once and kept in the database.
- **On iPhone**, alerts work only after adding the app to the Home Screen. That is Apple's rule.
- Both need the built app: `npm run build`, then open http://localhost:3000.

## Live link

One free server on Render (`render.yaml`) serves the app, the API and the WebSocket. The database is Supabase.

1. **Supabase:** make a project in Singapore. Copy the **Session pooler** address (port 5432). The match lock belongs to one connection, so the transaction pooler (port 6543) does not work.
2. Put `DATABASE_URL=<that address>` in a new file `.env.live`. Git ignores it.
3. `npm run live:library -w server` makes the tables and uploads the matches in `server/library/`.
4. **Render:** New > Blueprint > this repository. It asks for `DATABASE_URL`, `GEMINI_API_KEY` and `GROQ_API_KEY`.
5. Check it: `npm run check -w server -- https://<your-app>.onrender.com`
6. For an admin: sign up in the app, then `npm run live:admin -w server -- name@example.com`

- **Encrypted database link:** the server checks Supabase's own certificate (`server/certs/`).
- **Staying awake:** Render's free plan stops a server that nobody calls for 15 minutes, so the server calls itself every 10.
- **Limits per person** use the fan's own address, which Cloudflare, in front of Render, gives us.

## AI Usage Log

**Development period: 21–27 December 2026**

Krikbuzz Live was conceptualised, planned and directed by me, with Claude Code (Claude Opus) serving as the primary engineering execution tool. I owned the product vision, feature ideation, architecture decisions, UX, technical requirements, prioritisation and validation. Claude translated these decisions into working code, tests and documentation.

### AI Tools Used

| Tool | Purpose |
|---|---|
| Claude Code (Claude Opus) | Planning assistance, code implementation, testing, debugging and documentation |
| Gemini (Flash-Lite) | Live commentary, innings summaries and backup AI for Ask and chat |
| Groq (gpt-oss) | Natural-language match queries and chat moderation |
| Ollama | Early local-model experimentation; not used in production |

### Development & My Contributions

| Date | What I drove and decided |
|---|---|
| **21–22 Dec** | Defined the product vision, evaluated the initial prototype, finalised the UX direction, rejected Python and approved the TypeScript, PostgreSQL and Redis stack. Established architectural and free-hosting constraints before implementation. |
| **23 Dec** | Designed match behaviour, ball animations, prediction mechanics, WebSocket updates, DRS handling and adaptive reconnect/replay logic. |
| **24 Dec** | Defined the AI features: live commentary, Ask the Match and chat moderation. Asked for Ask the Match to work from our stored data format, and approved keeping factual processing in code. |
| **25 Dec** | Shaped commentary styles and match storytelling, refined the live score interface, and defined scorecard, authentication and prediction behaviour. |
| **26 Dec** | Directed fan chat, deployment, AI optimisation, innings summaries, voice Ask, offline scorecards, wicket alerts and leaderboard integration. |
| **27 Dec** | Directed final QA, security reviews and performance optimisation. Addressed database usage, query memory limits, mobile responsiveness and submission requirements. |

### AI Errors & Validation

I did not blindly accept AI-generated implementations. Claude and I tested the application, and I directed the fixes. I found the repetitive commentary, the chat moderation bypass, the wrong offline message, the keyboard problem and the failed strike-rotation question. Claude's checks found the no-ball facts, the memory and database usage, the input handling and the missing security headers.

| Issue identified | Resolution |
|---|---|
| Incorrect commentary facts (e.g. no-ball runs) | Validated generated commentary against actual ball data. |
| Repetitive commentary | Introduced varied headlines and repetition checks. |
| Chat moderation bypass | Strengthened AI rules and added deterministic word filtering. |
| AI-generated queries consuming excessive memory | Added a 32 MB limit and tests. |
| Excessive database polling | Optimised polling, reducing estimated usage from 4 GB to 1.3 GB/month. |
| Incorrect offline information and mobile layout issues | Corrected reconnect messaging and keyboard-responsive layouts. |
| Other functional and security issues | Fixed strike-rotation calculations, input handling and missing security headers. |

### Reliability & Testing

| Validation | Result |
|---|---|
| Automated tests | 122 |
| GitHub CI | Tests on every push |
| Live endpoint checks | 18 |
| Simulated concurrent fans | 50, with no missing balls observed |
| Manual testing | Phone-based testing and functional validation |
| Security testing | Memory, query and input-handling checks |

### Where AI Was Not Used

Scores, points, leaderboards, scorecards and common statistical questions are handled entirely by deterministic application code. I personally configured Render, Supabase, database connectivity and AI API credentials.

### Other Sources

Claude compared the app with another participant's public site and repository, and I used the comparison to decide what to improve, such as facts in commentary, database time limits, random reconnect times, file caching and tests on every push. No code or text was copied.

### Responsibility Split

| My responsibility | Claude Code's responsibility |
|---|---|
| Product vision and feature ideation | Code implementation |
| Architecture and technology decisions | Code generation and refactoring |
| UX and interaction design | Test generation |
| Technical requirements and prioritisation | Debugging and documentation |
| Infrastructure and API configuration | Implementing directed fixes |
| Manual testing and issue identification | Engineering execution |

**In essence:** I owned the what and why of Krikbuzz Live, and approved the how. Claude Code accelerated the engineering execution. Every major product decision, implementation direction and final acceptance remained mine.
