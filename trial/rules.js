// The starting values for the game. The scorekeeper can change any of them in the app
// (Scorekeeper, then Rules and payouts), and only what they changed is saved.
// A session keeps the values it was created with, so a change affects new sessions only.
// D1 to D13 are the defaults listed in the release 5 rules document.
export const RULES = {
  start: 83,                                   // D1: starting score
  floor: null,                                 // D2: lowest possible score. null = no floor
  // D6 and D12: golfers on the card in rounds 1 to 4, how many a fan needs, and what Who Goes Low pays.
  // The best-ranked golfers fill Group A first.
  groups: [
    { id: 'A', size: [3, 3, 3, 3], pick: 1, goesLow: 3 },
    { id: 'B', size: [12, 12, 12, 12], pick: 4, goesLow: 4 },
  ],
  on: { goesLow: true, lowFive: true, trap: true, birdies: true }, // a contest that is off scores 0 and is hidden
  lowFivePerStroke: 0.25,                      // strokes off per stroke under par
  guess: { min: 55, max: 80 },
  // To par on the course's three-hole stretch -> strokes off. The ends also cover anything beyond them.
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
  late: { plus: 0.25, neverAboveStart: true, closesAtPercent: 50 }, // D9
  tiebreak: ['guess', 'trap', 'birdies', 'entry'], // D10
  split: { lastMorningTee: '10:00' },          // used when a day is split into morning and afternoon
  finishAfterLastTeeMin: { early: 285, weekend: 250 }, // rounds 1 and 2, rounds 3 and 4
  // D11 and D13: a separate board with its own prize. Points for picking the winner in rounds 1 to 4.
  champion: { on: false, pays: { 1: 5, 2: 3, 3: 2, 4: 1 } },
  swapMin: 10,                                 // least time a fan gets to swap out a withdrawn golfer
};
// Built one way, with no switch: D4 (a birdie pick names one hole), D5 (no hole-in-one bonus),
// D7 (no Who Goes Low pick after the last tee-off), D8 (late Bear Trap).
