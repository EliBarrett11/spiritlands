// Stage 13: the 4-AI free-for-all sweep (npm run test:full), seeds 10-12: see tests/sim/ffa.ts.
import { type FfaRecorded } from '../sim/ffa';
import { ffaSeeds } from '../sim/ffaseeds';
import recorded from '../sim/ffa-recorded.json';

ffaSeeds([10, 11, 12], recorded.sweep as Record<string, FfaRecorded> as Record<number, FfaRecorded>);
