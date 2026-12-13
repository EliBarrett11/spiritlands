// Stage 13: the networked match on one client (prompt Parts 6 to 8).
//
// No DOM and no timers: the game loop calls frame(now) once per animation
// frame and feeds every relay message to receive(). The relay is the clock:
// tick T runs only once turn T has arrived, with exactly its commands
// (orderCommands is applied inside step()). See docs/notes/stage-13-net.md.
//
// - Pacing: ticks run at the match speed from the frame clock, out of a
//   jitter buffer of the turns that have arrived. When the buffer grows past
//   TARGET_BUFFER + 2 it runs extra ticks (up to MAX_CATCHUP_PER_FRAME a
//   frame) down to TARGET_BUFFER; more than REPLAY_ENTER behind (a rejoin, a
//   spectator joining late, a tab that slept) it switches to fast replay:
//   ticks without rendering, REPLAY_BUDGET_MS a frame, `progress` 0..1.
// - Checksums: every SUM_EVERY ticks, kept here and sent as `sum`. Ticks
//   replayed from a rejoin's log are only spot-checked (every
//   REPLAY_SUM_EVERY), since the relay allows 30 messages a second.
// - AI tribes (status 'ai' or 'left'): every client runs each AI's think()
//   every tick in shadow; only the host sends the commands (`cmd` with `as`),
//   the others throw them away. A tribe handed to the AI mid-match gets a
//   fresh AI (Normal) on each client when that client hears of it; see the
//   notes for why the different start ticks are harmless.

import { createMatch, step, checksumSections, combineSections, type MatchState, type MatchOptions } from '../sim/state';
import type { Command, CommandPayload } from '../sim/commands';
import { DIFF_NORMAL } from '../sim/difficulty';
import { RivalAI } from '../ai/rival';
import {
  SECTION_NAMES,
  SUM_EVERY,
  type ClientMessage,
  type PlayerView,
  type RelayMessage,
  type StartInfo,
  type SumReport,
  type TribeStatus,
} from './protocol';

/** An AI player: RivalAI, or a test double. */
export interface AIPlayer {
  think(m: MatchState): Command[];
}

export type AIFactory = (tribe: number, difficulty: number) => AIPlayer;

export const defaultAIFactory: AIFactory = (tribe, difficulty) => new RivalAI(tribe, { difficulty });

/**
 * Turns kept in hand to smooth jitter, at most. The buffer adapts: it starts
 * at `minBuffer` (0: a tick runs as soon as its turn is here, the least
 * delay), grows by one turn after each hitch (a tick late by half a period or
 * more because its turn was late), up to TARGET_BUFFER, and shrinks by one
 * after BUFFER_DECAY_MS without a hitch. Each turn held costs one tick period
 * (100 ms at 1x) of click-to-applied delay.
 */
export const TARGET_BUFFER = 2;
/** A buffer grown by hitches shrinks a turn after this long without one (ms). */
export const BUFFER_DECAY_MS = 20_000;
/** Most ticks one frame runs while catching up (rendering only the last). */
export const MAX_CATCHUP_PER_FRAME = 8;
/** Further behind than this many ticks: fast replay (no rendering, "Rejoining… 64%"). */
export const REPLAY_ENTER = 50;
/** Milliseconds of ticks per frame in fast replay. */
export const REPLAY_BUDGET_MS = 30;
/** Ticks replayed from a log are checksum-reported only this often (the relay rate-limits messages). */
export const REPLAY_SUM_EVERY = 500;
/** A rejoiner reports every checksum from this many ticks before its first live turn. */
export const LIVE_SUM_MARGIN = 100;
/**
 * In fast replay, shadow AIs think only in the last this many ticks before
 * catching up (option replayThink 'tail'): enough for their memory of the
 * current wave and the enemy armies they have seen.
 */
export const REPLAY_THINK_TAIL = 1200;
/** Commands not seen in a turn within this long are forgotten by the latency count (ms). */
const LATENCY_FORGET_MS = 5_000;

export type ReplayThink = 'all' | 'tail' | 'none';

export interface LockstepOptions {
  start: StartInfo;
  /** My lobby slot (from `welcome`); -1 for a spectator. */
  slot: number;
  /** Sends a message to the relay; `bulk` marks the host's AI commands (RelayConnection.send fits). */
  send: (msg: ClientMessage, bulk?: boolean) => void;
  /** Milliseconds, any origin (default performance.now). Only for pacing and the latency figures. */
  now?: () => number;
  /** Default: RivalAI. */
  makeAI?: AIFactory;
  /** Shadow AI thinking during fast replay: 'all' ticks (default: the AI costs under 10 % of a replay, and an AI there from the start then has exactly the host's memory), only the 'tail', or 'none'. */
  replayThink?: ReplayThink;
  /** Called after every tick (the game screen takes the tick's events here). */
  onStep?: (m: MatchState) => void;
  /** Called before every tick (the game screen snapshots positions to interpolate from). */
  onBeforeStep?: (m: MatchState) => void;
  /** The jitter buffer's least and most turns held (defaults 0 and TARGET_BUFFER; equal values fix it). */
  minBuffer?: number;
  maxBuffer?: number;
  /** Test only: extra match options (e.g. a smaller planetN). Every client must use the same. */
  matchOptions?: Partial<MatchOptions>;
}

/** The match options every client builds the match from (and the replay tool, from a report). */
export function matchOptionsFor(start: StartInfo, extra: Partial<MatchOptions> = {}): MatchOptions {
  return { ...extra, tribes: start.tribes.map((t) => ({ colour: t.colour, ai: t.ai })), fog: !start.reveal };
}

export function matchFromStart(start: StartInfo, extra: Partial<MatchOptions> = {}): MatchState {
  return createMatch(start.seed, matchOptionsFor(start, extra));
}

/** One checksum this client worked out. */
export interface SumRecord {
  tick: number;
  sum: number;
  sections: number[];
}

/** The names of the sections that differ between the reports (SECTION_NAMES order). */
export function differingSections(sums: readonly SumReport[]): string[] {
  const out: string[] = [];
  if (sums.length < 2) return out;
  SECTION_NAMES.forEach((name, k) => {
    if (sums.some((r) => r.sections[k] !== sums[0]!.sections[k])) out.push(name);
  });
  return out;
}

/** The command without its tick and player (the relay stamps both). */
export function payloadOf(cmd: CommandPayload | Command): CommandPayload {
  const { tick: _tick, player: _player, ...rest } = cmd as Command;
  return rest as CommandPayload;
}

export class LockstepClient {
  readonly start: StartInfo;
  readonly match: MatchState;
  /** My tribe id (-1 for a spectator). */
  readonly myTribe: number;
  /** Ticks per second (10 at 1x, 20 at 2x). */
  readonly tickRate: number;
  /** Every turn received, by tick (holes until they arrive). */
  readonly turns: Command[][] = [];
  /** Every checksum worked out, every SUM_EVERY ticks. */
  readonly sums: SumRecord[] = [];
  /** Each tribe's status (from the relay's `players` and `note`). */
  readonly status: TribeStatus[];
  /** The tribe whose player is the host (-1 unknown). */
  hostTribe = -1;
  /** Turns 0 .. received-1 have all arrived. */
  received = 0;
  /** In fast replay (rejoining or far behind): render nothing, show `progress`. */
  replaying = false;
  /** Set by `paused`: who, when it resumes by itself (this client's clock), pauses left per tribe. */
  paused: { by: number; until: number; left: number[] } | null = null;
  /** Set by `desync`: the match stops for good. */
  desync: { tick: number; sums: SumReport[] } | null = null;
  /** The sim ended the match (`ended` sent). */
  ended = false;
  /** The AIs this client runs (in shadow unless it is the host), by tribe. */
  readonly ais = new Map<number, AIPlayer>();
  /** For the replay figures: ms spent in fast replay, and ticks replayed. */
  replayMs = 0;
  replayTicks = 0;
  /** Most ticks behind seen (outside fast replay). */
  maxBehind = 0;
  /** Hitches: a tick ran more than 1.5 tick periods after the one before (outside fast replay), a stutter on screen. */
  hitches = 0;
  private lastTickAt = -1;
  private gapDev = 0;
  private gaps = 0;

  private send: LockstepOptions['send'];
  private now: () => number;
  private makeAI: AIFactory;
  private replayThink: ReplayThink;
  private onStep: ((m: MatchState) => void) | undefined;
  private onBeforeStep: ((m: MatchState) => void) | undefined;
  private readonly matchExtra: Partial<MatchOptions>;
  /** Turns held back now (adaptive, minBuffer..maxBuffer). */
  buffer: number;
  private readonly minBuffer: number;
  private readonly maxBuffer: number;
  private lastHitchAt = 0;
  /** Waiting for the buffer to fill (at the start, after running dry). */
  private filling = true;
  private lastFrame = -1;
  private acc = 0;
  private liveFrom = Number.POSITIVE_INFINITY;
  private replayTarget = 0;
  private replayFrom = 0;
  private caughtUpSent = false;
  private endedSent = false;
  private defeatSent = new Set<number>();
  private pendingCmds: { type: string; at: number }[] = [];
  private arrived = new Map<number, number[]>();
  private arrivedMs: number[] = [];
  private appliedMs: number[] = [];

  constructor(opts: LockstepOptions) {
    this.start = opts.start;
    this.send = opts.send;
    this.now = opts.now ?? (() => performance.now());
    this.makeAI = opts.makeAI ?? defaultAIFactory;
    this.replayThink = opts.replayThink ?? 'all';
    this.onStep = opts.onStep;
    this.onBeforeStep = opts.onBeforeStep;
    this.matchExtra = opts.matchOptions ?? {};
    this.minBuffer = Math.max(0, opts.minBuffer ?? 0);
    this.maxBuffer = Math.max(this.minBuffer, opts.maxBuffer ?? TARGET_BUFFER);
    this.buffer = this.minBuffer;
    this.myTribe = opts.slot < 0 ? -1 : opts.start.tribes.findIndex((t) => t.slot === opts.slot);
    this.tickRate = 10 * Math.max(1, opts.start.speed);
    this.match = matchFromStart(opts.start, this.matchExtra);
    this.status = opts.start.tribes.map((t) => (t.ai === null ? 'playing' : 'ai'));
    this.syncAIs();
  }

  /** The test-only match options this client was built with (for the report). */
  get matchOptions(): Partial<MatchOptions> {
    return this.matchExtra;
  }

  // --- what the game loop and UI read

  get tick(): number {
    return this.match.tick;
  }

  /** Turns that have arrived and not run yet. */
  get behindTicks(): number {
    return this.received - this.match.tick;
  }

  /** More than 2 s behind: show "Catching up". */
  get catchingUp(): boolean {
    return this.behindTicks > 2 * this.tickRate;
  }

  /**
   * How far the frame clock is into the next tick, 0..1, for interpolating
   * between the last two ticks (1 while waiting for turns: show the last tick).
   */
  get alpha(): number {
    if (this.filling || this.paused || this.replaying) return 1;
    return Math.max(0, Math.min(1, (this.acc * this.tickRate) / 1000));
  }

  /** Fast replay progress, 0..1 (1 when not replaying). */
  get progress(): number {
    if (!this.replaying) return 1;
    const span = this.replayTarget - this.replayFrom;
    if (span <= 0) return 1;
    return Math.max(0, Math.min(1, (this.match.tick - this.replayFrom) / span));
  }

  get isHost(): boolean {
    return this.myTribe >= 0 && this.hostTribe === this.myTribe;
  }

  /** My tribe's status ('playing' for a spectator's sake is meaningless: check myTribe). */
  get myStatus(): TribeStatus | null {
    return this.myTribe >= 0 ? this.status[this.myTribe]! : null;
  }

  /** Whether my orders go anywhere now. */
  get canCommand(): boolean {
    return this.myStatus === 'playing' && !this.desync && !this.paused && !this.replaying && this.match.tribes[this.myTribe]!.defeated < 0;
  }

  /** Milliseconds the pause has left (0 when not paused). */
  pauseMsLeft(): number {
    return this.paused ? Math.max(0, this.paused.until - this.now()) : 0;
  }

  /** Average delays, click to the turn arriving and to the tick running it (ms), over the last 100 commands. */
  latency(): { arrivedMs: number; appliedMs: number; samples: number } {
    const avg = (xs: number[]) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);
    return { arrivedMs: avg(this.arrivedMs), appliedMs: avg(this.appliedMs), samples: this.appliedMs.length };
  }

  /** How unevenly ticks run: the average distance of the time between ticks from the tick period (ms; 0 is perfectly even). */
  unevenMs(): number {
    return this.gaps === 0 ? 0 : this.gapDev / this.gaps;
  }

  /** The sections named different in the relay's desync message. */
  desyncSections(): string[] {
    return this.desync ? differingSections(this.desync.sums) : [];
  }

  /**
   * Whether a `start` message is this client's match (a reconnect without a
   * page refresh gets `start` and the whole log again: keep this client and
   * go on feeding it; the turns it already has are ignored).
   */
  isSameMatch(start: StartInfo): boolean {
    return JSON.stringify(start) === JSON.stringify(this.start);
  }

  // --- what the game loop and UI call

  /** Once the match screen is ready: `loaded` (the relay starts the turns when every human has sent it). */
  markLoaded(): void {
    this.send({ t: 'loaded' });
  }

  /** The local player's order: goes to the relay at once, lands with a turn. False if it can't be sent now. */
  sendCommand(cmd: CommandPayload | Command): boolean {
    if (!this.canCommand) return false;
    const payload = payloadOf(cmd);
    this.send({ t: 'cmd', cmd: payload });
    const now = this.now();
    this.pendingCmds = this.pendingCmds.filter((p) => now - p.at < LATENCY_FORGET_MS);
    this.pendingCmds.push({ type: payload.type, at: now });
    return true;
  }

  requestPause(): void {
    if (this.myStatus === 'playing' && !this.paused) this.send({ t: 'pause' });
  }

  requestResume(): void {
    if (this.myStatus === 'playing' && this.paused) this.send({ t: 'resume' });
  }

  /** Feed every relay message here (the ones it doesn't use are ignored). */
  receive(msg: RelayMessage): void {
    switch (msg.t) {
      case 'turn':
        this.onTurns(msg.tick, [msg.cmds], true);
        break;
      case 'turns':
        this.onTurns(msg.from, msg.turns, false);
        break;
      case 'players':
        this.onPlayers(msg.players);
        break;
      case 'note': {
        const st: Record<typeof msg.what, TribeStatus> = { dropped: 'dropped', back: 'playing', ai: 'ai', left: 'left' };
        if (msg.tribe >= 0 && msg.tribe < this.status.length && this.status[msg.tribe] !== 'defeated') {
          this.setStatus(msg.tribe, st[msg.what]);
          this.syncAIs();
        }
        break;
      }
      case 'paused':
        this.paused = { by: msg.by, until: this.now() + msg.ms, left: [...msg.left] };
        break;
      case 'resumed':
        this.paused = null;
        break;
      case 'desync':
        this.desync = { tick: msg.tick, sums: msg.sums };
        break;
    }
  }

  /**
   * One animation frame: runs the ticks that are due (and catch-up ticks, or a
   * slice of fast replay). Returns the ticks run; render the match after it
   * (nothing while `replaying`).
   */
  frame(now: number = this.now()): number {
    const elapsed = this.lastFrame < 0 ? 0 : Math.max(0, Math.min(250, now - this.lastFrame));
    this.lastFrame = now;
    if (this.desync) return 0;
    if (this.paused && now >= this.paused.until) this.paused = null; // the relay's `resumed` is on its way
    if (this.paused) {
      this.lastTickAt = -1;
      this.filling = true;
    }
    let ran = 0;
    if (!this.replaying && this.behindTicks > REPLAY_ENTER) this.enterReplay();
    if (this.replaying) {
      ran = this.replaySlice(REPLAY_BUDGET_MS);
    } else {
      const period = 1000 / this.tickRate;
      this.acc += elapsed;
      const due = Math.floor(this.acc / period);
      this.acc -= due * period;
      const behind = this.behindTicks;
      // A jitter buffer: after running dry, wait until more than `buffer` turns
      // are here, then run on the clock at the match rate, eating into them,
      // until it runs dry again. Past buffer + 2 waiting, catch up.
      let n = 0;
      if (this.filling) {
        if (behind > this.buffer) {
          this.filling = false;
          n = Math.max(1, due);
          this.acc = 0;
        }
      } else {
        n = Math.min(due, behind);
        if (n < due) {
          this.filling = true; // ran dry
          this.acc = 0;
        }
      }
      if (behind - n > this.buffer + 2) n = Math.min(behind - this.buffer, Math.max(due, MAX_CATCHUP_PER_FRAME));
      if (behind > this.maxBehind) this.maxBehind = behind;
      ran = this.advance(n);
      if (ran > 0) {
        let grew = false;
        if (this.lastTickAt >= 0) {
          const gap = (now - this.lastTickAt) / ran;
          if (gap > 1.5 * period) {
            this.hitches++;
            this.lastHitchAt = now;
            if (this.buffer < this.maxBuffer) {
              this.buffer++;
              grew = true;
            }
          }
          this.gapDev += Math.abs(gap - period);
          this.gaps++;
        }
        // (the gap a growing buffer makes on purpose is no hitch)
        this.lastTickAt = grew ? -1 : now;
      }
      if (this.buffer > this.minBuffer && now - this.lastHitchAt > BUFFER_DECAY_MS) {
        this.buffer--;
        this.lastHitchAt = now;
      }
    }
    this.afterTicks();
    return ran;
  }

  /** Runs up to `maxTicks` ticks while their turns are here. Returns the ticks run. */
  advance(maxTicks: number): number {
    let n = 0;
    while (n < maxTicks && !this.desync && this.match.tick < this.received) {
      this.stepOne();
      n++;
    }
    return n;
  }

  /** Fast replay for at most `budgetMs` of CPU time; returns the ticks run. Ends replay once caught up. */
  replaySlice(budgetMs: number): number {
    if (!this.replaying) this.enterReplay();
    const t0 = cpuNow();
    let n = 0;
    while (!this.desync && this.match.tick < this.received) {
      this.stepOne();
      n++;
      if ((n & 7) === 0 && cpuNow() - t0 >= budgetMs) break;
    }
    this.replayMs += cpuNow() - t0;
    this.replayTicks += n;
    this.replayTarget = Math.max(this.replayTarget, this.received);
    if (this.behindTicks <= this.buffer + 1) this.exitReplay();
    return n;
  }

  /** Fast replay of up to `maxTicks` ticks, by count (tools and tests). */
  replayChunk(maxTicks: number): number {
    if (!this.replaying) this.enterReplay();
    const t0 = cpuNow();
    const n = this.advance(maxTicks);
    this.replayMs += cpuNow() - t0;
    this.replayTicks += n;
    this.replayTarget = Math.max(this.replayTarget, this.received);
    if (this.behindTicks <= this.buffer + 1) this.exitReplay();
    this.afterTicks();
    return n;
  }

  // --- inside

  private enterReplay(): void {
    this.replaying = true;
    this.replayFrom = this.match.tick;
    this.replayTarget = this.received;
  }

  private exitReplay(): void {
    this.replaying = false;
    this.acc = 0;
    this.lastTickAt = -1;
    this.filling = true;
  }

  private onTurns(from: number, list: Command[][], live: boolean): void {
    if (live && this.liveFrom === Number.POSITIVE_INFINITY) this.liveFrom = Math.max(0, from - LIVE_SUM_MARGIN);
    const now = this.now();
    for (let k = 0; k < list.length; k++) {
      const tick = from + k;
      if (tick < 0 || this.turns[tick] !== undefined) continue; // a rejoin's log repeats what we have
      const cmds = list[k]!;
      this.turns[tick] = cmds;
      if (live && this.myTribe >= 0 && this.pendingCmds.length > 0) {
        for (const c of cmds) {
          if (c.player !== this.myTribe) continue;
          const i = this.pendingCmds.findIndex((p) => p.type === c.type);
          if (i < 0) continue;
          const at = this.pendingCmds[i]!.at;
          this.pendingCmds.splice(i, 1);
          pushCapped(this.arrivedMs, now - at);
          const list2 = this.arrived.get(tick) ?? [];
          list2.push(at);
          this.arrived.set(tick, list2);
        }
      }
    }
    while (this.turns[this.received] !== undefined) this.received++;
  }

  private onPlayers(players: PlayerView[]): void {
    this.hostTribe = -1;
    for (const p of players) {
      if (p.tribe < 0 || p.tribe >= this.status.length) continue;
      this.setStatus(p.tribe, p.status);
      if (p.host) this.hostTribe = p.tribe;
    }
    this.syncAIs();
  }

  private setStatus(tribe: number, st: TribeStatus): void {
    if (this.status[tribe] === st) return;
    this.status[tribe] = st;
    if (tribe === this.myTribe && st !== 'ai') this.caughtUpSent = false;
  }

  /** Starts an AI for every tribe in the AI's hands, stops it for tribes back with their player. */
  private syncAIs(): void {
    this.status.forEach((st, t) => {
      const wants = st === 'ai' || st === 'left';
      if (wants && !this.ais.has(t)) {
        this.ais.set(t, this.makeAI(t, this.start.tribes[t]!.ai ?? DIFF_NORMAL));
      } else if (!wants && this.ais.has(t) && (st === 'playing' || st === 'defeated')) {
        this.ais.delete(t);
      }
    });
  }

  private stepOne(): void {
    const m = this.match;
    const tick = m.tick;
    // The AIs look at the match before the tick, as offline.
    if (this.ais.size > 0) this.runAIs(tick);
    this.onBeforeStep?.(m);
    step(m, this.turns[tick]!);
    this.onStep?.(m);
    const at = this.arrived.get(tick);
    if (at) {
      const now = this.now();
      for (const t0 of at) pushCapped(this.appliedMs, now - t0);
      this.arrived.delete(tick);
    }
    if (m.tick % SUM_EVERY === 0) this.recordSum();
  }

  private runAIs(tick: number): void {
    if (this.replaying) {
      if (this.replayThink === 'none') return;
      if (this.replayThink === 'tail' && this.received - tick > REPLAY_THINK_TAIL) return;
    }
    const sending = this.isHost && !this.replaying;
    for (const [tribe, ai] of this.ais) {
      if (tribe === this.myTribe && this.status[tribe] === 'playing') continue;
      const out = ai.think(this.match);
      if (!sending) continue;
      for (const c of out) this.send({ t: 'cmd', cmd: payloadOf(c), as: tribe }, true);
    }
  }

  private recordSum(): void {
    const m = this.match;
    const sections = checksumSections(m);
    const rec: SumRecord = { tick: m.tick, sum: combineSections(sections), sections };
    this.sums.push(rec);
    if (this.myTribe < 0) return;
    const st = this.status[this.myTribe];
    if (st !== 'playing' && st !== 'ai') return;
    if (m.tick < this.liveFrom && m.tick % REPLAY_SUM_EVERY !== 0) return;
    this.send({ t: 'sum', tick: rec.tick, sum: rec.sum, sections: rec.sections });
  }

  /** Defeats, the end, and the hand-back after a rejoin. */
  private afterTicks(): void {
    const m = this.match;
    if (this.myTribe >= 0) {
      const mine = m.tribes[this.myTribe]!;
      if (mine.defeated >= 0 && this.status[this.myTribe] === 'playing' && !this.defeatSent.has(this.myTribe)) {
        this.defeatSent.add(this.myTribe);
        this.send({ t: 'defeated' });
      }
      if (!this.replaying && !this.desync && this.status[this.myTribe] === 'ai' && !this.caughtUpSent && this.behindTicks <= this.buffer + 2) {
        this.caughtUpSent = true;
        this.send({ t: 'caughtUp' });
      }
      if (m.result.endTick >= 0 && !this.endedSent) {
        this.endedSent = true;
        this.send({ t: 'ended', tick: m.result.endTick, winner: m.result.winner >= 0 ? m.result.winner : -1 });
      }
    }
    if (m.result.endTick >= 0) this.ended = true;
    if (this.isHost && !this.replaying) {
      for (const t of this.ais.keys()) {
        if (m.tribes[t]!.defeated >= 0 && !this.defeatSent.has(t) && (this.status[t] === 'ai' || this.status[t] === 'left')) {
          this.defeatSent.add(t);
          this.send({ t: 'defeated', as: t });
        }
      }
    }
  }
}

/** Real time for the replay budget (the injected `now` may be a test's fake clock). */
function cpuNow(): number {
  return performance.now();
}

function pushCapped(xs: number[], v: number): void {
  xs.push(v);
  if (xs.length > 100) xs.shift();
}
