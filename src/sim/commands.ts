// Player input becomes command objects stamped with the tick they apply on.
// In lockstep multiplayer every client feeds the same commands into step().

export type PlayerId = number;

/** No gameplay commands exist yet; `noop` exercises the plumbing. */
export type CommandPayload = { type: 'noop' };

export type Command = CommandPayload & {
  /** The tick on which this command is applied. */
  tick: number;
  player: PlayerId;
};

/** Holds commands until their tick comes up. Ordering is deterministic. */
export class CommandQueue {
  private byTick = new Map<number, Command[]>();

  push(cmd: Command): void {
    let list = this.byTick.get(cmd.tick);
    if (!list) {
      list = [];
      this.byTick.set(cmd.tick, list);
    }
    list.push(cmd);
  }

  /**
   * Removes and returns the commands for `tick`, sorted by player and then by
   * arrival order, so every client applies them in the same order.
   */
  take(tick: number): Command[] {
    const list = this.byTick.get(tick);
    if (!list) return [];
    this.byTick.delete(tick);
    return list
      .map((c, i) => ({ c, i }))
      .sort((a, b) => a.c.player - b.c.player || a.i - b.i)
      .map((e) => e.c);
  }

  get pendingCount(): number {
    let n = 0;
    for (const list of this.byTick.values()) n += list.length;
    return n;
  }
}
