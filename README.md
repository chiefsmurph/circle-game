# Circle Battle (circle-game)

John's original realtime game, upgraded. Same repo, same server idea, same accounts and high scores. The board is now the new one
(shared TypeScript engine, canvas client, phone + computer layouts) and the **server owns the game**.

## How it fits together
```
shared/engine/   the game engine (circles, ownership grid, bots, match rules) + its tests. Used by BOTH sides.
shared/protocol.ts   message types and the original lists (bot names, bad words, banners)
server/          express + socket.io 4 + pg. rooms.ts = rooms, rounds, bots, scoring; store.ts = Postgres / in-memory scores
client/          the new canvas client (Vite build). online.ts = online mode, sim.ts = replay of the server's taps
public/          John's ORIGINAL jQuery client, untouched, served at /classic/ (see "Classic" below)
server.js        tiny launcher: runs dist/server.cjs
test/ e2e/       server tests (vitest) and headless browser tests (Playwright)
```
The server steps the engine at a fixed 60 ticks per second, decides positions, ownership and the winner, and rebroadcasts every tap
with its tick. A browser sends only taps (x, y, its own counter). It replays the same engine, shows its own tap instantly and
reconciles; the final result and percentages always come from the server.

## Run it locally
```
export PATH=$(ls -d ~/.nvm/versions/node/*/bin | tail -1):$PATH   # node 20+
npm ci
npm run build          # client -> dist/client, server -> dist/server.cjs
npm start              # http://localhost:5000/circleclash/   (also at /)
```
No database needed: without `config.js` / `DATABASE_URL` the score list lives in memory. For Postgres copy `config.example.js` to
`config.js` (gitignored) or set `DATABASE_URL` (+ `PGSSL=1`). The existing `highscores` table is used as it is; the server only runs
`CREATE TABLE IF NOT EXISTS` and parameterised SELECT/INSERT/UPDATE. One new table, `matchwins` (id, username, won_at timestamptz) + an index on `won_at`, holds the recent winners; nothing is ever deleted. If it cannot be created the game logs one line and runs on Postgres with an empty winners board.

Tests: `npm test` (engine, replay, server: 2 and 6 clients, malformed/flooding/cheating, reconnect, bots, private isolation).
Browser tests (headless, muted, never a visible window): `npm run build && npm run test:e2e` (screenshots land in `e2e-out/`).

## Rules in the online game
- PLAY = straight into the main room (one room, max 6, a second opens automatically when full). PLAY A FRIEND = straight to a private link `?g=code`.
- Main room: starts at medium circles, medium speed, 15 s rounds. Every round is its own game. The person who won has about 7 s to pick size, speed and time (10/15/20 s) for the next one; if nobody picks, or a computer won, the next game is a surprise (never the same twice in a row). The winner also gets a BEAT ME link to send a friend (`?by=name`). It goes back to medium when the room empties. Computers fill the board to four players and one steps out for each person who joins (none from four people up). Each has a habit: one goes after whoever is winning, one takes open space, one saves it for the end. They use their circles at the pace the people use theirs (live, average of everybody, above or below by up to 5 to 35%, an amount drawn once per game, with each computer drifting on its own inside it); how smart they are is a separate level that moves after each round. While anybody is in there, the title's PLAY button says "N playing now" (`GET online`).
  Private room: no computer unless the host adds one; the host picks circle size and round time between games.
- Rounds start by themselves with 2 or more players after 3-2-1-GO. First to 3 round wins (best of 5).
- Game end lasts 7 s (25 s after a best of 5 in a private room, which the host can choose). On phones the match-end screen has the chat log, a 'say something' box and TAKE A BREAK under it (computers use the side panel). The mute button (round, top right of the title and online screens, remembered on the device) mirrors the M key.
- Take a break (match end or main-room lobby; socket event `break`, strict boolean): the seat is kept, you see the lobby-style screen with the player list and chat, you are tagged 'on a break', not put into rounds, and I'M BACK puts you in the next one. Break people do not count for the computer rule or for starting rounds (computers alone never play) but do count for room emptiness. A winner who goes on break loses the pick. After 10 minutes a break seat in a full main room is released.
- Recent winners (socket event `recentWinners`, window hour/day/week/month, cached 5 s): top 10 by matches won in the rolling window, ties by most recent win. A win is a human winning a match outright in a main room. Shown first on HIGH SCORES (default 24 HOURS), which is also a button on the title screen.
- Joining mid-round: you watch, then play the next round. Lose the connection: you keep your seat for 20 s.
- Names: 3 to 10 letters/numbers, remembered on the device, no password (the original handshake login underneath, same cookie).
- Scores (the original rules, now computed by the server): winner `ceil(score * (1 + winByPerc*humans/2/100))`, everybody else
  `ceil(score * (1 - winByPerc/3/100))`. Streak = consecutive round wins; `games` = best streak, `points` = sum of win margins in it.
  High scores = "top streaks" (ORDER BY games, points) and "top players overall" (ORDER BY score).

## Classic (/classic/)
The original `public/` files are kept as they were and served at `/classic/`. They cannot play against this server: they speak
socket.io 1.x and count the winner's pixels in the browser (the thing the new server will not trust). Treat `/classic/` as an archive.

## Deploy (later, by hand) and rollback
See the end of the build report; short version: on the box `git fetch && git checkout together`, `npm ci`, `npm run build`,
`pm2 restart <the circle app only>`. Roll back with `git checkout <previous commit>`, `npm ci`, `npm run build`, `pm2 restart <app>`.
Never `pm2 restart all`.

## Android
`android/` is the Capacitor wrapper of the old `public/` client. Its build tools (`@capacitor/*`) are devDependencies; they are not
part of the server. Run `npx cap sync android` on a machine with Android Studio when you want to rebuild the app.

## Player history and the matchmaking plan

`circle_rounds` keeps one row per person per round (taps, seconds, people, computers, won, % of the board). `store.profile(name)` turns it into: taps per second over the last 7 games, games and minutes in the last 24 h and 7 days, win rate, first played. Only the speed is used today (the computers' starting pace).

Plan for when there is a crowd (not built): rooms of 3 to 6, grouped by speed (last 7 games + this game) and how much they win, then by how long and how much they have played. Fit beats filling a room: two new people start their own room rather than joining three fast veterans.

## Limited circles, and first-game tips

Everybody has a stack of 4 circles. It refills at 0.7 a second plus 12 x the share of the board you own (5 a second at most), see `shared/engine/stack.ts`. A tap drops one; holding unloads the stack and keeps going as it refills. So fast fingers do not matter, and there are real choices: take land (more circles later), hit the leader (slows them down), or save up for the end. Simulated with four equally good players, a flat refill made "save for the end" win 9 of 10 games; with land paying, each plan wins 19 to 30% (`test/skill.test.ts` keeps it that way). The server keeps the real count and lends 0.6 of a circle for lag. Computers use the same stack and keep to the pace at which the people use theirs. SAME SCREEN play has no stack.

Until a device has finished its first match, the countdown says what wins and a banner names the leader to cover (`client/src/app/tips.ts`).
