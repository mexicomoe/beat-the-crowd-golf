// Courses the game can be played on. The scorekeeper can edit these or add more in the app.
// birdieRate is the share of rounds with birdie or better on each hole, measured from PGA Tour rounds
// (golfastr data; the note says how many). The tough holes were chosen for the most double bogeys or worse,
// except at PGA West Stadium, where the finish is a near tie and is the part on TV.
// La Quinta, Torrey Pines North and Scottsdale have no real trap, so those are close calls.
// split: whether rounds 1 and 2 have a morning and an afternoon wave.
// The payouts were set for PGA National only.
export const COURSES = {
  'pga-national': {
    id: 'pga-national', name: 'PGA National', timezone: 'America/New_York', split: true,
    pars: [4, 4, 5, 4, 3, 4, 3, 4, 4, 5, 4, 4, 4, 4, 3, 4, 3, 5],
    birdieRate: [0.24, 0.12, 0.52, 0.24, 0.1, 0.1, 0.1, 0.2, 0.21, 0.65, 0.16, 0.14, 0.25, 0.14, 0.12, 0.12, 0.12, 0.48],
    trap: { name: 'Bear Trap', holes: [15, 16, 17] },
    note: 'Measured from 1,222 rounds, 2024 to 2026.',
  },
  'pga-west-stadium': {
    id: 'pga-west-stadium', name: 'PGA West, Stadium Course', timezone: 'America/Los_Angeles', split: false,
    pars: [4, 4, 4, 3, 5, 3, 4, 5, 4, 4, 5, 4, 3, 4, 4, 5, 3, 4],
    birdieRate: [0.22, 0.3, 0.14, 0.21, 0.5, 0.09, 0.33, 0.59, 0.19, 0.2, 0.39, 0.29, 0.11, 0.3, 0.14, 0.38, 0.14, 0.15],
    trap: { name: 'Closing Three', holes: [16, 17, 18] },
    note: 'Measured from 900 rounds, 2023 to 2026.',
  },
  'pga-west-nicklaus': {
    id: 'pga-west-nicklaus', name: 'PGA West, Nicklaus Course', timezone: 'America/Los_Angeles', split: false,
    pars: [4, 4, 3, 5, 4, 4, 5, 3, 4, 4, 5, 3, 4, 4, 5, 4, 3, 4],
    birdieRate: [0.33, 0.27, 0.09, 0.57, 0.31, 0.21, 0.63, 0.15, 0.2, 0.32, 0.69, 0.23, 0.33, 0.32, 0.4, 0.29, 0.15, 0.18],
    trap: { name: 'Tough Three', holes: [8, 9, 18] },
    note: 'Measured from 616 rounds, 2023 to 2026.',
  },
  'la-quinta': {
    id: 'la-quinta', name: 'La Quinta Country Club', timezone: 'America/Los_Angeles', split: false,
    pars: [4, 4, 3, 4, 5, 5, 3, 4, 4, 4, 5, 3, 5, 4, 3, 4, 4, 4],
    birdieRate: [0.3, 0.15, 0.11, 0.31, 0.63, 0.68, 0.22, 0.26, 0.26, 0.22, 0.64, 0.13, 0.59, 0.12, 0.14, 0.17, 0.27, 0.19],
    trap: { name: 'Tough Three', holes: [1, 2, 3] },
    note: 'Measured from 619 rounds, 2023 to 2026.',
  },
  'torrey-pines-south': {
    id: 'torrey-pines-south', name: 'Torrey Pines, South Course', timezone: 'America/Los_Angeles', split: false,
    pars: [4, 4, 3, 4, 4, 5, 4, 3, 5, 4, 3, 4, 5, 4, 4, 3, 4, 5],
    birdieRate: [0.15, 0.19, 0.17, 0.09, 0.1, 0.52, 0.12, 0.17, 0.31, 0.14, 0.08, 0.05, 0.22, 0.13, 0.08, 0.11, 0.14, 0.39],
    trap: { name: 'Tough Three', holes: [12, 13, 14] },
    note: 'Measured from 1,195 rounds, 2023 to 2026.',
  },
  'torrey-pines-north': {
    id: 'torrey-pines-north', name: 'Torrey Pines, North Course', timezone: 'America/Los_Angeles', split: false,
    pars: [4, 4, 3, 4, 5, 4, 4, 3, 5, 5, 4, 3, 4, 4, 3, 4, 5, 4],
    birdieRate: [0.2, 0.08, 0.07, 0.11, 0.54, 0.14, 0.37, 0.09, 0.42, 0.53, 0.24, 0.09, 0.14, 0.15, 0.09, 0.28, 0.52, 0.08],
    trap: { name: 'Tough Three', holes: [2, 3, 4] },
    note: 'Measured from 601 rounds, 2023 to 2026.',
  },
  'tpc-scottsdale': {
    id: 'tpc-scottsdale', name: 'TPC Scottsdale, Stadium Course', timezone: 'America/Phoenix', split: true,
    pars: [4, 4, 5, 3, 4, 4, 3, 4, 4, 4, 4, 3, 5, 4, 5, 3, 4, 4],
    birdieRate: [0.15, 0.13, 0.53, 0.15, 0.16, 0.15, 0.08, 0.11, 0.15, 0.17, 0.1, 0.1, 0.55, 0.12, 0.38, 0.16, 0.38, 0.16],
    trap: { name: 'Tough Three', holes: [10, 11, 12] },
    note: 'Measured from 1,608 rounds, 2023 to 2026.',
  },
};
// Used for a new course until its own numbers are known (all Tour courses, 2024 to 2026).
export const TYPICAL_BIRDIE = { 3: 0.15, 4: 0.18, 5: 0.48, 6: 0.48 };
