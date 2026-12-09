import type { CharSet } from './charset.js';
import { FormatonUnsupportedError } from './errors.js';
import type { Node } from './parser.js';

/**
 * Thompson NFA state. Besides plain epsilon edges there are two guarded
 * kinds: `bol` (`^`, passable only at position 0) and `eol` (`$`). Once a
 * path crosses `$` it may not consume any more characters.
 */
export interface NfaState {
  eps: number[];
  bol: number[];
  eol: number[];
  chars: Array<{ set: CharSet; to: number }>;
}

export interface Nfa {
  states: NfaState[];
  start: number;
  accept: number;
  /** Can reach acceptance from position 0 while still allowed to consume characters. */
  liveN0: Uint8Array;
  /** Can reach acceptance after position 0 while still allowed to consume characters. */
  liveN1: Uint8Array;
  /** Can reach acceptance from position 0 using only epsilon moves (after a `$`). */
  liveE0: Uint8Array;
  /** Can reach acceptance after position 0 using only epsilon moves (after a `$`). */
  liveE1: Uint8Array;
}

export const MAX_STATES = 200_000;

export function buildNfa(ast: Node): Nfa {
  const states: NfaState[] = [];
  const add = (): number => {
    if (states.length >= MAX_STATES) throw new FormatonUnsupportedError('Pattern is too large');
    states.push({ eps: [], bol: [], eol: [], chars: [] });
    return states.length - 1;
  };

  interface Frag {
    s: number;
    e: number;
  }

  const build = (n: Node): Frag => {
    switch (n.t) {
      case 'set': {
        const s = add();
        const e = add();
        if (!n.set.isEmpty) states[s].chars.push({ set: n.set, to: e });
        return { s, e };
      }
      case 'assert': {
        const s = add();
        const e = add();
        (n.kind === '^' ? states[s].bol : states[s].eol).push(e);
        return { s, e };
      }
      case 'seq': {
        if (n.items.length === 0) {
          const s = add();
          return { s, e: s };
        }
        let f = build(n.items[0]);
        for (let i = 1; i < n.items.length; i++) {
          const g = build(n.items[i]);
          states[f.e].eps.push(g.s);
          f = { s: f.s, e: g.e };
        }
        return f;
      }
      case 'alt': {
        const s = add();
        const e = add();
        for (const o of n.options) {
          const f = build(o);
          states[s].eps.push(f.s);
          states[f.e].eps.push(e);
        }
        return { s, e };
      }
      case 'rep': {
        const s = add();
        let cur = s;
        for (let i = 0; i < n.min; i++) {
          const f = build(n.node);
          states[cur].eps.push(f.s);
          cur = f.e;
        }
        const e = add();
        if (n.max === Infinity) {
          const f = build(n.node);
          states[cur].eps.push(f.s, e);
          states[f.e].eps.push(f.s, e);
        } else {
          // x{0,k} as (x(x(x)?)?)? so the NFA stays linear in k.
          for (let i = n.min; i < n.max; i++) {
            const f = build(n.node);
            states[cur].eps.push(f.s, e);
            cur = f.e;
          }
          states[cur].eps.push(e);
        }
        return { s, e };
      }
    }
  };

  const f = build(ast);
  const nfa: Nfa = {
    states,
    start: f.s,
    accept: f.e,
    liveN0: new Uint8Array(states.length),
    liveN1: new Uint8Array(states.length),
    liveE0: new Uint8Array(states.length),
    liveE1: new Uint8Array(states.length),
  };
  computeLiveness(nfa);
  return nfa;
}

/**
 * Marks states from which acceptance is reachable, split by both `$` (normal vs
 * epsilon-only) and `^` (at position 0 where `bol` edges may be crossed vs
 * after position 0 where they may not).
 */
function computeLiveness(nfa: Nfa): void {
  const { states, accept, liveN0, liveN1, liveE0, liveE1 } = nfa;
  const n = states.length;

  const revEps: number[][] = Array.from({ length: n }, () => []); // eps
  const revEpsBol: number[][] = Array.from({ length: n }, () => []); // eps, bol
  const revE0: number[][] = Array.from({ length: n }, () => []); // eps, bol, eol
  const revE1: number[][] = Array.from({ length: n }, () => []); // eps, eol
  const revN1: number[][] = Array.from({ length: n }, () => []); // eps, chars
  states.forEach((st, i) => {
    for (const t of st.eps) {
      revEps[t].push(i);
      revEpsBol[t].push(i);
      revE0[t].push(i);
      revE1[t].push(i);
      revN1[t].push(i);
    }
    for (const t of st.bol) {
      revEpsBol[t].push(i);
      revE0[t].push(i);
    }
    for (const t of st.eol) {
      revE0[t].push(i);
      revE1[t].push(i);
    }
    for (const { to } of st.chars) revN1[to].push(i);
  });

  const flood = (mark: Uint8Array, seeds: number[], rev: number[][]) => {
    const stack: number[] = [];
    for (const s of seeds) {
      if (!mark[s]) {
        mark[s] = 1;
        stack.push(s);
      }
    }
    while (stack.length) {
      const x = stack.pop()!;
      for (const p of rev[x]) {
        if (!mark[p]) {
          mark[p] = 1;
          stack.push(p);
        }
      }
    }
  };

  flood(liveE0, [accept], revE0);
  flood(liveE1, [accept], revE1);

  const seedsN1 = [accept];
  states.forEach((st, i) => {
    if (st.eol.some((t) => liveE1[t])) seedsN1.push(i);
  });
  flood(liveN1, seedsN1, revN1);

  const seedsN0 = [accept];
  states.forEach((st, i) => {
    if (st.eol.some((t) => liveE0[t]) || st.chars.some((e) => liveN1[e.to])) seedsN0.push(i);
  });
  flood(liveN0, seedsN0, revEpsBol);
}
