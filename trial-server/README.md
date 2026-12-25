# February 2027 trial app

The game people play is in `trial/`. This folder holds the part that lets phones share one leaderboard. The demo page (`index.html` at the top of the repository) is separate and unchanged.

| File | What it does |
|---|---|
| `trial/rules.js` | The starting value of every rule and payout. Day to day, change them in the app's Admin Console |
| `trial/settings.js` | What the Admin Console can edit, with limits |
| `trial/courses.js` | Pars, birdie rates and the tough holes for each course |
| `trial/engine.js` | The scoring rules (release 5) |
| `trial/handler.js` | The game server: entries, deadlines, withdrawals, birdie picks |
| `trial/field.js` | Turns a pasted list of golfers into sessions and cards |
| `trial/replay.js` | Turns a real past session into a fast-forward one that scores itself |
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

A free Supabase project pauses after about a week with little use. The database job `keep-awake` asks the server for its session list every 3 hours to prevent that. It is at the end of `schema.sql`.

## Admin Console

Open the scorekeeper link, then **Admin Console**. Changes are saved in the database and apply to sessions that aren't open yet. An open session keeps the rules it opened with.

Courses come from `courses.js` until edited in the console. The payouts were set for PGA National only. Where a tournament uses several courses on one day, set up a session with only the golfers playing one course.

## The list of golfers

One golfer per line: name, tee time, starting hole, rank, and from round 2 his score to par so far. Put `*` before the defending champion.

- **Rank** is the golfer's standing by player rating before the tournament, and 1 is best. Use the same ranks for all four rounds. Leave it blank for a golfer with no rating.
- Every golfer in the session can be picked. The app ranks them and makes the groups: Group A is the top 4, Group C is the bottom sixth (at least 3), and Group B is everyone in between. For 60 golfers that is 4, 46 and 10.
- Fifteen golfers are featured: all of Group A, the best 8 in Group B and the best 3 in Group C. Fans find anyone else by search.
- The session's leader (from round 2) and the defending champion are always featured, in place of the lowest-ranked featured golfer in their own group.
- When you type the scores, each fan can use one searched golfer. The Scores screen lists the featured golfers and anyone a fan picked, so nobody else needs scoring. Group sizes and this limit are in the Admin Console. Replays have no limit.

## Late fans

Fans who join after the session's last tee-off play the late game: their own leaderboard, no Who Goes Low pick, and the usual late starting score. Entry closes at halfway, and the app then points them to the afternoon session if there is one.

## Emails

The app asks each player for an email once, except in practice and replays. Emails are kept in the database under `people`, and only the scorekeeper's screens receive them. An email that is already in use never opens that player's picks by itself. A second phone needs the code shown on the first one, or the scorekeeper taps **New phone** after checking who they are. **Delete every player email** is in the Admin Console. Use it when the prizes are settled.

## Replays

A replay plays a real past session in 5 to 45 minutes, on everyone's own phone. Scores load by themselves, so the scorekeeper can play too. Set one up from the Scorekeeper screen.

The past scores are saved in the database with the `keeper.savePast` action. Keep them out of this repository, which is public, or players could look up the results. Finish times for each hole are estimated. Tournament Champion is always off in a replay.

## Choices that go beyond the rules document

- **Stale scores.** A golfer whose last score is over 25 minutes old is not offered in Who Birdies Next, because hand entry has fallen behind on him. `staleAfterMin` in `rules.js` controls this.
- **Finishing a session.** The scorekeeper confirms the final, so one wrong last tap can't lock in the wrong winner.
- **No automatic scores.** The PGA Tour's terms of use ban automated copying of live scoring, so nothing here reads its site.
