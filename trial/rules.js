// The starting values for the game. The scorekeeper can change any of them in the app
// (Scorekeeper, then Admin Console), and only what they changed is saved.
// A session keeps the values it was created with, so a change affects new sessions only.
// D1 to D13 are the defaults listed in the release 5 rules document.
export const RULES = {
  start: 83,                                   // D1: starting score
  floor: null,                                 // D2: lowest possible score. null = no floor
  // D6 and D12: golfers on the card in rounds 1 to 4, how many a fan needs, and what Who Goes Low pays.
  // Golfers are ranked by how good they were before the tournament and fill Group A first.
  // skip: how many are left off just above the group, so ranks 11 to 20 are not on the card.
  groups: [
    { id: 'A', skip: 0, size: [4, 4, 4, 4], pick: 1, goesLow: 3 },
    { id: 'B', skip: 0, size: [6, 6, 6, 6], pick: 3, goesLow: 4 },
    { id: 'C', skip: 10, size: [5, 5, 5, 5], pick: 1, goesLow: 6 },
  ],
  on: { goesLow: true, lowFive: true, trap: true, birdies: true }, // a contest that is off scores 0 and is hidden
  lowFivePerStroke: 0.25,                      // strokes off per stroke under par
  guess: { min: 55, max: 80 },
  // To par on the course's tough holes -> strokes off. The ends also cover anything beyond them.
  trapPays: { '-3': 3, '-2': 2.5, '-1': 2, '0': 1, '1': -0.5, '2': -1, '3': -1.5 },
  birdiesNext: {
    firstAfterMin: 30, everyMin: 20, openMin: 5,
    offer: 4, minOffer: 2, maxSpread: 0.10,
    birdie: 0.25, eagle: 0.5,
    limit: null,                               // D3: most strokes per session. null = no limit
    // Not in the rules document. Scores are typed in by hand, so a golfer whose last score is
    // older than this is left out: he has probably played on. null = off
    staleAfterMin: 25,
  },
  late: { plus: 0.25, neverAboveStart: true, closesAtPercent: 50, ownGame: true, byCard: true }, // D9
  // ownGame: fans who join after the last tee-off play only each other. byCard: the last tee-off on the card, not in the whole session
  tiebreak: ['guess', 'trap', 'birdies', 'entry'], // D10
  split: { lastMorningTee: '10:00' },          // used when a day is split into morning and afternoon
  finishAfterLastTeeMin: { early: 285, weekend: 250 }, // rounds 1 and 2, rounds 3 and 4
  // D11 and D13: a separate board with its own prize. Points for picking the winner in rounds 1 to 4.
  // live: a fan has one pick and may switch it in a later session, for that round's points.
  // Not live: a new pick every session, and the best right one counts.
  champion: { on: false, live: true, pays: { 1: 5, 2: 3, 3: 2, 4: 1 } },
  askEmail: true,                              // once per player, seen only by the scorekeeper
  swapMin: 10,                                 // least time a fan gets to swap out a withdrawn golfer
};
// Built one way, with no switch: D4 (a birdie pick names one hole), D5 (no hole-in-one bonus),
// D7 (no Who Goes Low pick after the last tee-off), D8 (late Bear Trap).
