// queue.mjs — who may go to the model now, and how many are before the others.
//
//   * So many places as the model takes snippets at the same time (models.mjs).
//   * First come, first served, but one visitor does not fill all places while others wait: whoever
//     comes stands before all those whose visitor has more snippets ahead of them, at the model or
//     in the line. Nobody is moved after that, so nobody waits for ever: when none of theirs is
//     ahead any more, no newcomer gets before them.
//   * So the line is the order in which they will go in, and the number that a page shows is true
//     at that moment. It can grow: when somebody comes who has none there yet, and we have.
export class Queue {
  /** In the order in which they will go in: {visitor, onMove, before, enter} */
  #line = [];
  #inside = new Set();

  constructor(width) {
    this.width = width;
  }

  /**
   * Wait for a place.
   * @param {string|null} visitor null: nobody knows whose it is (after a restart), so it is alone
   * @param {{signal: AbortSignal, onMove: (before: number) => void}} options onMove: so many are
   *   before this one now. Never called when there is a place at once
   * @returns {Promise<() => void>} gives the place back; a second time it does nothing
   */
  enter(visitor, { signal, onMove }) {
    return new Promise((resolve, reject) => {
      const giveUp = () => {
        this.#line = this.#line.filter((other) => other !== one);
        reject(signal.reason);
        this.#move();
      };
      const one = {
        visitor,
        onMove,
        before: null,
        enter: () => {
          signal.removeEventListener('abort', giveUp);
          this.#inside.add(one);
          resolve(() => { if (this.#inside.delete(one)) this.#move(); });
        },
      };
      if (signal.aborted) return reject(signal.reason);
      signal.addEventListener('abort', giveUp);
      const behind = this.#line.findIndex((other) => this.#ahead(other) > this.#ahead(one));
      this.#line.splice(behind < 0 ? this.#line.length : behind, 0, one);
      return this.#move();
    });
  }

  /** How many of the same visitor's are ahead of this one. Of one that is not in the line yet: all of them. */
  #ahead({ visitor, before }) {
    const ahead = [...this.#inside, ...this.#line.slice(0, before ?? undefined)];
    return visitor === null ? 0 : ahead.filter((other) => other.visitor === visitor).length;
  }

  #move() {
    while (this.#line.length && this.#inside.size < this.width) this.#line.shift().enter();
    for (const [before, one] of this.#line.entries()) {
      if (one.before === before) continue;
      one.before = before;
      one.onMove(before);
    }
  }
}
