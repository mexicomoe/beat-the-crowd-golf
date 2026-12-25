// Every value in the game lives here. Change a number, and the whole app follows.
// D1 to D11 are the defaults listed in the release 5 rules document.
// A session keeps the values it was created with, so a change here affects new sessions only.
export const RULES = {
  start: 83,                                   // D1: starting score
  floor: null,                                 // D2: lowest possible score. null = no floor
  whoGoesLow: { A: 3, B: 4, C: 4 },        // strokes off, by the golfer's group
  lowFivePerStroke: 0.25,                      // strokes off per stroke under par
  groups: { A: 3, B: 6, C: 6 },                // D6: golfers on the card
  picks: { A: 1, B: 2, C: 2 },                 // how many of each a fan needs
  guess: { min: 55, max: 80 },
  trap: {
    name: 'Bear Trap',
    holes: [15, 16, 17],                       // in the order they are played
    // to par on the three holes -> strokes off. The ends also cover anything beyond them.
    pays: { '-3': 3, '-2': 2.5, '-1': 2, '0': 1, '1': -0.5, '2': -1, '3': -1.5 },
  },
  birdiesNext: {
    firstAfterMin: 30, everyMin: 20, openMin: 5,
    offer: 4, minOffer: 2, maxSpread: 0.10,
    birdie: 0.25, eagle: 0.5,
    limit: null,                               // D3: most strokes per session. null = no limit
    // Not in the rules document. Scores are typed in by hand, so a golfer whose last score is
    // older than this is left out: he has probably played on. null = off
    staleAfterMin: 25,
  },
  late: { plus: 0.25, neverAboveStart: true }, // D9
  tiebreak: ['guess', 'trap', 'birdies', 'entry'], // D10
  split: { on: true, lastMorningTee: '10:00' },
  finishAfterLastTeeMin: { weekday: 285, weekend: 250 },
  swapMin: 10,                                 // least time a fan gets to swap out a withdrawn golfer
  course: {
    name: 'PGA National', timezone: 'America/New_York',
    pars: [4, 4, 5, 4, 3, 4, 3, 4, 4, 5, 4, 4, 4, 4, 3, 4, 3, 5],
    // birdie or better, measured at PGA National 2024 to 2026
    birdieRate: [.24, .12, .52, .24, .10, .10, .10, .20, .21, .65, .16, .14, .25, .14, .12, .12, .12, .48],
  },
};
// Built one way, with no switch: D4 (a birdie pick names one hole), D5 (no hole-in-one bonus),
// D7 (no Who Goes Low pick after the last tee-off), D8 (late Bear Trap), D11 (no Tournament Champion).
