# February 2027 trial app

The game people play is in `trial/`. This folder holds the part that lets phones share one leaderboard. The demo page (`index.html` at the top of the repository) is separate and unchanged.

| File | What it does |
|---|---|
| `trial/rules.js` | **Every score value and time limit. Change numbers here.** |
| `trial/engine.js` | The scoring rules (release 5) |
| `trial/handler.js` | The game server: entries, deadlines, withdrawals, birdie picks |
| `trial/field.js` | Turns a pasted list of golfers into sessions and cards |
| `trial/practice.js` | Practice mode: the same server, running in the browser with made-up golfers |
| `trial/app.js` | The screens |
| `trial/config.js` | The address of the hosted server. Empty means practice only |
| `trial-server/schema.sql` | The one database table |
| `trial-server/store.js`, `functions/api/index.ts` | Connects the game server to a Supabase database |

Run the tests with `npm test`. They include both worked scores from the rules document (72.75 and 75.95) and a full morning session.

## Turning on real sessions

1. Create a Supabase project and run `schema.sql`.
2. Set the secret `BTC_SCOREKEEPER_KEY` to a long random string (letters, numbers, `-` and `_`). Never put it in this repository, which is public.
3. Deploy the function `api` with JWT checking off. Phones have no login, and the function does its own checks.
4. Put the function's address in `trial/config.js`, and raise the version in `trial/sw.js`.
5. The scorekeeper opens `…/trial/#keeper=THE_KEY` once on their phone.

A free Supabase project pauses after 7 days without use, so open it again the week of the trial.

## Choices that go beyond the rules document

- **Stale scores.** A golfer whose last score is over 25 minutes old is not offered in Who Birdies Next, because hand entry has fallen behind on him. `staleAfterMin` in `rules.js` controls this.
- **Finishing a session.** The scorekeeper confirms the final, so one wrong last tap can't lock in the wrong winner.
- **No automatic scores.** The PGA Tour's terms of use ban automated copying of live scoring, so nothing here reads its site.
