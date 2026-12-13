// A quick AI-against-AI seed for `npm test` (one file each, so the three run
// side by side): see tests/sim/rivalry.ts. The seeds are the "quick" ones in
// rivalry-recorded.json, written by `npm run balance`.
// Stage 13 (npm test under 90 s): the second sim plays the first 5 minutes (stage 14a; 10 before); test:full
// (SPIRIT_FULL) checks two sims stay in step over the whole match.
import { QUICK, rivalrySeeds } from './rivalry';

rivalrySeeds(Object.keys(QUICK).map(Number).slice(0, 1), QUICK, process.env.SPIRIT_FULL ? Infinity : 3000);
