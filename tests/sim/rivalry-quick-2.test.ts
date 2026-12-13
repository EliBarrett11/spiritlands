// A quick AI-against-AI seed: see tests/sim/rivalry.ts. The seeds are the "quick" ones in
// rivalry-recorded.json, written by `npm run balance`.
import { describe, it } from 'vitest';
import { QUICK, rivalrySeeds } from './rivalry';

// Stage 14a (npm test under 90 s): the second quick seed plays only in test:full
// (SPIRIT_FULL), where two sims check they stay in step over the whole match. Quick
// seed 1 still plays its recorded result in `npm test`, with two sims for 5 minutes.
if (process.env.SPIRIT_FULL) rivalrySeeds(Object.keys(QUICK).map(Number).slice(1, 2), QUICK, Infinity);
else describe.skip('rivalry quick seed 2 (test:full only)', () => it('plays in test:full', () => {}));
