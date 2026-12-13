// A quick AI-against-AI seed: see tests/sim/rivalry.ts. The seeds are the "quick" ones in
// rivalry-recorded.json, written by `npm run balance`.
import { describe, it } from 'vitest';
import { QUICK, rivalrySeeds } from './rivalry';

// Stage 14a (npm test under 90 s): the third quick seed plays only in test:full
// (SPIRIT_FULL), where two sims check they stay in step over the whole match. Quick
// seeds 1 and 2 still play their recorded results in `npm test`.
if (process.env.SPIRIT_FULL) rivalrySeeds(Object.keys(QUICK).map(Number).slice(2, 3), QUICK, Infinity);
else describe.skip('rivalry quick seed 3 (test:full only)', () => it('plays in test:full', () => {}));
