// A quick AI-against-AI seed for `npm test` (one file each, so the three run
// side by side): see tests/sim/rivalry.ts. The seeds are the "quick" ones in
// rivalry-recorded.json, written by `npm run balance`.
import { QUICK, rivalrySeeds } from './rivalry';

// Stage 13 (npm test under 90 s): here only one sim plays the match; seed 34 (quick-1)
// and test:full (SPIRIT_FULL) check two sims stay in step over the whole match.
rivalrySeeds(Object.keys(QUICK).map(Number).slice(2, 3), QUICK, process.env.SPIRIT_FULL ? Infinity : 0);
