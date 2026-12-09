// A quick AI-against-AI seed for `npm test` (one file each, so the three run
// side by side): see tests/sim/rivalry.ts. The seeds are the "quick" ones in
// rivalry-recorded.json, written by `npm run balance`.
import { QUICK, rivalrySeeds } from './rivalry';

rivalrySeeds(Object.keys(QUICK).map(Number).slice(2, 3), QUICK);
