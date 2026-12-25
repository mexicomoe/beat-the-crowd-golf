# February 2027 trial app

The game people play is in `trial/`. This folder holds the part that lets phones share one leaderboard. The demo page (`index.html` at the top of the repository) is separate and unchanged.

| File | What it does |
|---|---|
| `trial/rules.js` | The starting value of every rule and payout. Day to day, change them in the app's Admin Console |
| `trial/settings.js` | What the Admin Console can edit, with limits |
| `trial/courses.js` | Pars, birdie rates and the tough stretch for each course |
| `trial/engine.js` | The scoring rules (release 5) |
| `trial/handler.js` | The game server: entries, deadlines, withdrawals, birdie picks |
| `trial/field.js` | Turns a pasted list of golfers into sessions and cards |
| `trial/practice.js` | Practice mode: the same server, running in the browser with made-up golfers |
| `trial/app.js` | The screens |
| `trial/config.js` | The address of the hosted server. Empty means practice only |
| `trial-server/schema.sql` | The one database table |
| `trial-server/server.js`, `store.js`, `functions/api/index.ts` | Connects the game server to a Supabase database |

Run the tests with `npm test`. They include both worked scores from the rules document (72.75 and 75.95) and a full morning session.

## How real sessions are hosted

The Supabase project is `btc-golf-trial`.

- **Database:** `schema.sql`.
- **Scorekeeper key:** only its SHA-256 fingerprint is stored, in the row `config / secret / keeper` as `{"hash": "..."}`. Never put the key in this repository, which is public. To change it, replace the fingerprint.
- **Server:** the function `api`, with JWT checking off because phones have no login and the server does its own checks. Deploy `functions/api/index.ts` with `COMMIT` replaced by the commit to run. **A change to the rules or the server needs a new deploy**, not only a merge.
- **App:** `trial/config.js` holds the function's address.
- **Scorekeeper's phone:** open `…/trial/#keeper=THE_KEY` once.

A free Supabase project pauses after 7 days without use, so open it again the week of the trial.

## Admin Console

Open the scorekeeper link, then **Admin Console**. Changes are saved in the database and apply to sessions that aren't open yet. An open session keeps the rules it opened with.

Courses come from `courses.js` until edited in the console. The payouts were set for PGA National only. Where a tournament uses several courses on one day, set up a session with only the golfers playing one course.

## Choices that go beyond the rules document

- **Stale scores.** A golfer whose last score is over 25 minutes old is not offered in Who Birdies Next, because hand entry has fallen behind on him. `staleAfterMin` in `rules.js` controls this.
- **Finishing a session.** The scorekeeper confirms the final, so one wrong last tap can't lock in the wrong winner.
- **No automatic scores.** The PGA Tour's terms of use ban automated copying of live scoring, so nothing here reads its site.
