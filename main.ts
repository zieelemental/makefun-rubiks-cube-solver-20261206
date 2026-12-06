// Rubik's Cube solver: my own implementation of Herbert Kociemba's two-phase
// algorithm (phase 1 to the subgroup <U, D, R2, F2, L2, B2>, phase 2 inside it),
// written from scratch for this competition.
//
// How it works
// ------------
// A cube is held in cubie form (corner/edge permutation + orientation).  The
// search works on five coordinates: corner twist (2187), edge flip (2048),
// the UD-slice position (495), the URF..DLF corner permutation (20160) and the
// UR..DF edge permutation (20160).  Move tables and pruning tables for those
// coordinates are built at start-up by breadth-first search, so the repository
// ships no tables at all.  The search itself is iterative deepening over the
// phase-1 depth: for each phase-1 length it enumerates the phase-1 sequences
// (pruned by the combined slice/twist and slice/flip tables) and, for every
// sequence that lands in the subgroup, runs a phase-2 search (pruned by the
// combined corner/edge-permutation tables) for the shortest completion.  It
// first finds one solution of at most 22 moves, then keeps improving it until
// a fixed node budget is spent.  The same search is run from three
// orientations (each of the three axes as the U/D axis) and the shortest
// solution wins.  Everything is budgeted by node count, never by the clock,
// so two runs write byte-identical output.  No network, no randomness.
//
// Usage: node main.ts  (reads /input/<id>/cube.txt, writes
// /output/<id>/solution.txt; MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override)

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Faces U, R, F, D, L, B.  A facelet string holds 54 letters in that order,
// nine per face, read row by row as the face is seen from outside (U up for
// R, F, L, B; F at the bottom of U's picture, F at the top of D's).

const FACES = 'URFDLB';

// The six face turns as cubie permutations and orientation changes.
// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR,
// DF, DL, DB, FR, FL, BL, BR.
const TURNS = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

const fl = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fl('U', 9), fl('R', 1), fl('F', 3)], [fl('U', 7), fl('F', 1), fl('L', 3)],
  [fl('U', 1), fl('L', 1), fl('B', 3)], [fl('U', 3), fl('B', 1), fl('R', 3)],
  [fl('D', 3), fl('F', 9), fl('R', 7)], [fl('D', 1), fl('L', 9), fl('F', 7)],
  [fl('D', 7), fl('B', 9), fl('L', 7)], [fl('D', 9), fl('R', 9), fl('B', 7)],
];
const EDGE_FACELET = [
  [fl('U', 6), fl('R', 2)], [fl('U', 8), fl('F', 2)], [fl('U', 4), fl('L', 2)], [fl('U', 2), fl('B', 2)],
  [fl('D', 6), fl('R', 8)], [fl('D', 2), fl('F', 8)], [fl('D', 4), fl('L', 8)], [fl('D', 8), fl('B', 8)],
  [fl('F', 6), fl('R', 4)], [fl('F', 4), fl('L', 6)], [fl('B', 6), fl('L', 4)], [fl('B', 4), fl('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** The cubie form of a facelet string, or null when it names no cube. */
function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === c1 && cc[2] === c2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ------------------------------------------------------------------ combinatorics
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];
const CNK = Array.from({ length: 13 }, (_, n) => Array.from({ length: 13 }, (_, k) => (k > n ? 0 : FACT[n] / (FACT[k] * FACT[n - k]))));

const rotLeft = (a, l, r) => {
  const t = a[l];
  for (let i = l; i < r; i++) a[i] = a[i + 1];
  a[r] = t;
};
const rotRight = (a, l, r) => {
  const t = a[r];
  for (let i = r; i > l; i--) a[i] = a[i - 1];
  a[l] = t;
};

// The index of a subset of cubies among their positions: a combination part
// (which positions hold them) times k! plus a permutation part (their order).
// `perm` holds a cubie id per position, or -1 for cubies outside the subset.
// fromEnd scans the positions from the end, which is how the slice edges are
// counted (their combination then has index 0 exactly when they sit in the
// slice slots).  Scratch arrays are passed in to avoid allocation.
function permIndex(perm, nPos, start, end, fromEnd, our) {
  const k = end - start + 1;
  let a = 0;
  let x = 0;
  if (fromEnd) {
    for (let j = nPos - 1; j >= 0; j--) {
      if (perm[j] >= start && perm[j] <= end) {
        a += CNK[nPos - 1 - j][x + 1];
        our[k - 1 - x] = perm[j];
        x++;
      }
    }
  } else {
    for (let j = 0; j < nPos; j++) {
      if (perm[j] >= start && perm[j] <= end) {
        a += CNK[j][x + 1];
        our[x] = perm[j];
        x++;
      }
    }
  }
  let b = 0;
  for (let j = k - 1; j >= 0; j--) {
    let kk = 0;
    while (our[j] !== start + j) {
      rotLeft(our, 0, j);
      kk++;
    }
    b = (j + 1) * b + kk;
  }
  return a * FACT[k] + b;
}

/** The inverse: place cubies start..end by index, -1 elsewhere. */
function permPlace(perm, nPos, start, end, fromEnd, index, our) {
  const k = end - start + 1;
  for (let i = 0; i < k; i++) our[i] = start + i;
  let b = index % FACT[k];
  let a = (index / FACT[k]) | 0;
  for (let i = 0; i < nPos; i++) perm[i] = -1;
  for (let j = 1; j < k; j++) {
    let kk = b % (j + 1);
    b = (b / (j + 1)) | 0;
    while (kk-- > 0) rotRight(our, 0, j);
  }
  let x = k - 1;
  if (fromEnd) {
    for (let j = 0; j < nPos; j++) {
      const c = CNK[nPos - 1 - j][x + 1];
      if (a - c >= 0) {
        perm[j] = our[k - 1 - x];
        a -= c;
        x--;
      }
    }
  } else {
    for (let j = nPos - 1; j >= 0; j--) {
      const c = CNK[j][x + 1];
      if (a - c >= 0) {
        perm[j] = our[x];
        a -= c;
        x--;
      }
    }
  }
}

// Corner twist (base 3 over the first seven corners) and edge flip (base 2
// over the first eleven edges); the last one follows from the parity.
const twistOf = (co) => {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + co[i];
  return v;
};
const twistTo = (t, co) => {
  let parity = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = t % 3;
    t = (t / 3) | 0;
    parity += co[i];
  }
  co[7] = (3 - (parity % 3)) % 3;
};
const flipOf = (eo) => {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + eo[i];
  return v;
};
const flipTo = (f, eo) => {
  let parity = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = f % 2;
    f = (f / 2) | 0;
    parity += eo[i];
  }
  eo[11] = (2 - (parity % 2)) % 2;
};

const cornerParity = (cp) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cp[j] > cp[i]) s++;
  return s % 2;
};

// ---------------------------------------------------------------------- tables
const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 495;
const N_FR = 11880; // slice position (495) x slice-edge order (24)
const N_CP = 20160; // URF..DLF corner permutation
const N_EP = 20160; // UR..DF edge permutation (valid only inside phase 2)
const N_SLICE2 = 24;
const N_URTOUL = 1320; // UR..UL edge permutation (valid everywhere)
const N_UBTODF = 1320; // UB..DF edge permutation (valid everywhere)
const N_MERGE = 336; // ...and below 336 each once the cube is in the subgroup

// Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
// Moves allowed after a move of face f: never the same face twice, and of a
// pair of opposite faces only the order U D, R L, F B (U then D is one
// sequence, D then U the same cube, so one ordering is enough).
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++) {
    if (last === 6 || (face !== last && face !== last - 3)) for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  }
  return out;
});
const NEXT2 = Array.from({ length: 7 }, (_, last) =>
  MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3)),
);
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

const T = {};

function buildTables() {
  // --- move tables: apply each face turn to each coordinate value.
  const co = new Array(8);
  const eo = new Array(12);
  const cp = new Array(8);
  const ep = new Array(12);
  const our = new Array(12);
  const tmp = new Array(12);

  // Twist: corner orientation only (permutation is the identity here).
  T.twist = new Int32Array(N_TWIST * 18);
  for (let i = 0; i < N_TWIST; i++) {
    twistTo(i, co);
    for (let f = 0; f < 6; f++) {
      for (let k = 0; k < 3; k++) {
        for (let to = 0; to < 8; to++) tmp[to] = (co[TURNS[f].cp[to]] + TURNS[f].co[to]) % 3;
        for (let to = 0; to < 8; to++) co[to] = tmp[to];
        T.twist[i * 18 + f * 3 + k] = twistOf(co);
      }
      for (let to = 0; to < 8; to++) tmp[to] = (co[TURNS[f].cp[to]] + TURNS[f].co[to]) % 3;
      for (let to = 0; to < 8; to++) co[to] = tmp[to];
    }
  }

  // Flip: edge orientation only.
  T.flip = new Int32Array(N_FLIP * 18);
  for (let i = 0; i < N_FLIP; i++) {
    flipTo(i, eo);
    for (let f = 0; f < 6; f++) {
      for (let k = 0; k < 3; k++) {
        for (let to = 0; to < 12; to++) tmp[to] = (eo[TURNS[f].ep[to]] + TURNS[f].eo[to]) % 2;
        for (let to = 0; to < 12; to++) eo[to] = tmp[to];
        T.flip[i * 18 + f * 3 + k] = flipOf(eo);
      }
      for (let to = 0; to < 12; to++) tmp[to] = (eo[TURNS[f].ep[to]] + TURNS[f].eo[to]) % 2;
      for (let to = 0; to < 12; to++) eo[to] = tmp[to];
    }
  }

  // FRtoBR: the four slice edges (8..11) among the twelve edge slots.
  T.fr = new Int32Array(N_FR * 18);
  for (let i = 0; i < N_FR; i++) {
    permPlace(ep, 12, 8, 11, true, i, our);
    for (let f = 0; f < 6; f++) {
      for (let k = 0; k < 3; k++) {
        for (let to = 0; to < 12; to++) tmp[to] = ep[TURNS[f].ep[to]];
        for (let to = 0; to < 12; to++) ep[to] = tmp[to];
        T.fr[i * 18 + f * 3 + k] = permIndex(ep, 12, 8, 11, true, our);
      }
      for (let to = 0; to < 12; to++) tmp[to] = ep[TURNS[f].ep[to]];
      for (let to = 0; to < 12; to++) ep[to] = tmp[to];
    }
  }

  // URFtoDLF: corners 0..5 among the eight corner slots.
  T.cp = new Int32Array(N_CP * 18);
  for (let i = 0; i < N_CP; i++) {
    permPlace(cp, 8, 0, 5, false, i, our);
    for (let f = 0; f < 6; f++) {
      for (let k = 0; k < 3; k++) {
        for (let to = 0; to < 8; to++) tmp[to] = cp[TURNS[f].cp[to]];
        for (let to = 0; to < 8; to++) cp[to] = tmp[to];
        T.cp[i * 18 + f * 3 + k] = permIndex(cp, 8, 0, 5, false, our);
      }
      for (let to = 0; to < 8; to++) tmp[to] = cp[TURNS[f].cp[to]];
      for (let to = 0; to < 8; to++) cp[to] = tmp[to];
    }
  }

  // URtoDF: edges 0..5 among the twelve edge slots.
  T.ep = new Int32Array(N_EP * 18);
  for (let i = 0; i < N_EP; i++) {
    permPlace(ep, 12, 0, 5, false, i, our);
    for (let f = 0; f < 6; f++) {
      for (let k = 0; k < 3; k++) {
        for (let to = 0; to < 12; to++) tmp[to] = ep[TURNS[f].ep[to]];
        for (let to = 0; to < 12; to++) ep[to] = tmp[to];
        T.ep[i * 18 + f * 3 + k] = permIndex(ep, 12, 0, 5, false, our);
      }
      for (let to = 0; to < 12; to++) tmp[to] = ep[TURNS[f].ep[to]];
      for (let to = 0; to < 12; to++) ep[to] = tmp[to];
    }
  }

  // URtoUL: edges 0..2 among the twelve edge slots.
  T.urtoul = new Int32Array(N_URTOUL * 18);
  for (let i = 0; i < N_URTOUL; i++) {
    permPlace(ep, 12, 0, 2, false, i, our);
    for (let f = 0; f < 6; f++) {
      for (let k = 0; k < 3; k++) {
        for (let to = 0; to < 12; to++) tmp[to] = ep[TURNS[f].ep[to]];
        for (let to = 0; to < 12; to++) ep[to] = tmp[to];
        T.urtoul[i * 18 + f * 3 + k] = permIndex(ep, 12, 0, 2, false, our);
      }
      for (let to = 0; to < 12; to++) tmp[to] = ep[TURNS[f].ep[to]];
      for (let to = 0; to < 12; to++) ep[to] = tmp[to];
    }
  }

  // UBtoDF: edges 3..5 among the twelve edge slots.
  T.ubtodf = new Int32Array(N_UBTODF * 18);
  for (let i = 0; i < N_UBTODF; i++) {
    permPlace(ep, 12, 3, 5, false, i, our);
    for (let f = 0; f < 6; f++) {
      for (let k = 0; k < 3; k++) {
        for (let to = 0; to < 12; to++) tmp[to] = ep[TURNS[f].ep[to]];
        for (let to = 0; to < 12; to++) ep[to] = tmp[to];
        T.ubtodf[i * 18 + f * 3 + k] = permIndex(ep, 12, 3, 5, false, our);
      }
      for (let to = 0; to < 12; to++) tmp[to] = ep[TURNS[f].ep[to]];
      for (let to = 0; to < 12; to++) ep[to] = tmp[to];
    }
  }

  // Merge the two halves into the UR..DF coordinate.  Once the cube is in
  // the subgroup, edges 0..5 all sit in the eight non-slice slots, so each
  // half is below 336 there, and the two halves never claim the same slot.
  T.merge = new Int32Array(N_MERGE * N_MERGE).fill(-1);
  {
    const ea = new Array(12);
    const eb = new Array(12);
    for (let x = 0; x < N_MERGE; x++) {
      for (let y = 0; y < N_MERGE; y++) {
        permPlace(ea, 12, 0, 2, false, x, our);
        permPlace(eb, 12, 3, 5, false, y, our);
        let ok = true;
        for (let i = 0; i < 12; i++) {
          if (ea[i] !== -1) {
            if (eb[i] !== -1) {
              ok = false;
              break;
            }
            eb[i] = ea[i];
          }
        }
        T.merge[x * N_MERGE + y] = ok ? permIndex(eb, 12, 0, 5, false, our) : -1;
      }
    }
  }

  // Slice position alone (495 x 18), derived from the FRtoBR table.
  T.slice = new Int32Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++) for (let m = 0; m < 18; m++) T.slice[s * 18 + m] = (T.fr[s * 24 * 18 + m] / N_SLICE2) | 0;

  // --- pruning tables by breadth-first search (queue-based, one pass).
  const bfs = (size, moves, step) => {
    const table = new Uint8Array(size).fill(255);
    const queue = new Int32Array(size);
    table[0] = 0;
    let head = 0;
    let tail = 1;
    queue[0] = 0;
    while (head < tail) {
      const i = queue[head++];
      const d = table[i];
      for (let k = 0; k < moves.length; k++) {
        const j = step(i, moves[k]);
        if (table[j] === 255) {
          table[j] = d + 1;
          queue[tail++] = j;
        }
      }
    }
    return table;
  };
  const ALL18 = Array.from({ length: 18 }, (_, m) => m);
  // Phase 1: (twist, slice) and (flip, slice) combined.
  T.pruneTwistSlice = bfs(N_TWIST * N_SLICE, ALL18, (i, m) => {
    const slice = i % N_SLICE;
    const twist = (i / N_SLICE) | 0;
    return T.twist[twist * 18 + m] * N_SLICE + T.slice[slice * 18 + m];
  });
  T.pruneFlipSlice = bfs(N_FLIP * N_SLICE, ALL18, (i, m) => {
    const slice = i % N_SLICE;
    const flip = (i / N_SLICE) | 0;
    return T.flip[flip * 18 + m] * N_SLICE + T.slice[slice * 18 + m];
  });
  // Phase 2: (corner permutation, slice order, parity) and (edge
  // permutation, slice order, parity).  Inside phase 2 the slice edges stay
  // in the slice, so the FRtoBR coordinate is just its order part (0..23).
  T.pruneCp = bfs(N_CP * N_SLICE2 * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (T.cp[c * 18 + m] * N_SLICE2 + T.fr[slice * 18 + m]) * 2 + (parity ^ ((m % 3 === 1) ? 0 : 1));
  });
  T.pruneEp = bfs(N_EP * N_SLICE2 * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (T.ep[c * 18 + m] * N_SLICE2 + T.fr[slice * 18 + m]) * 2 + (parity ^ ((m % 3 === 1) ? 0 : 1));
  });
}

// ------------------------------------------------------------------ the search
// Search state for one cube (reset per cube).
const S = {
  nodes: 0,
  limit: 0,
  stop: false,
  firstOnly: false,
  best: null, // Int8Array of move numbers
  bestLen: 0,
  path: new Int8Array(64),
  // starting coordinates
  flip0: 0,
  twist0: 0,
  fr0: 0,
  slice0: 0,
  cp0: 0,
  urtoul0: 0,
  ubtodf0: 0,
  parity0: 0,
};

const dist1 = (flip, twist, slice) =>
  Math.max(T.pruneFlipSlice[flip * N_SLICE + slice], T.pruneTwistSlice[twist * N_SLICE + slice]);
const dist2 = (cp, ep, fr, parity) =>
  Math.max(T.pruneEp[(ep * N_SLICE2 + fr) * 2 + parity], T.pruneCp[(cp * N_SLICE2 + fr) * 2 + parity]);

// Phase 2: complete the cube from a subgroup state within `togo` moves.
function phase2(depth, togo, cp, ep, fr, parity, lastFace) {
  if (++S.nodes > S.limit) {
    S.stop = true;
    return false;
  }
  if (togo === 0) return dist2(cp, ep, fr, parity) === 0;
  if (dist2(cp, ep, fr, parity) > togo) return false;
  const next = NEXT2[lastFace];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    S.path[depth] = m;
    if (
      phase2(
        depth + 1,
        togo - 1,
        T.cp[cp * 18 + m],
        T.ep[ep * 18 + m],
        T.fr[fr * 18 + m],
        parity ^ ((m % 3 === 1) ? 0 : 1),
        (m / 3) | 0,
      )
    ) {
      return true;
    }
    if (S.stop) return false;
  }
  return false;
}

// Try the phase-2 completions of a phase-1 sequence of length d1.  The
// UR..DF edge coordinate is rebuilt from its two halves (see the merge
// table): it is only meaningful once the cube is in the subgroup.
function tryPhase2(d1) {
  let cp = S.cp0;
  let urtoul = S.urtoul0;
  let ubtodf = S.ubtodf0;
  let fr = S.fr0;
  let parity = S.parity0;
  for (let i = 0; i < d1; i++) {
    const m = S.path[i];
    cp = T.cp[cp * 18 + m];
    urtoul = T.urtoul[urtoul * 18 + m];
    ubtodf = T.ubtodf[ubtodf * 18 + m];
    fr = T.fr[fr * 18 + m];
    parity ^= (m % 3 === 1) ? 0 : 1;
  }
  const ep = T.merge[urtoul * N_MERGE + ubtodf];
  if (ep < 0) return; // the halves claim the same slot: no subgroup state
  const lastFace = d1 === 0 ? 6 : (S.path[d1 - 1] / 3) | 0;
  const d2min = dist2(cp, ep, fr, parity);
  for (let d2 = d2min; d1 + d2 < S.bestLen; d2++) {
    if (phase2(d1, d2, cp, ep, fr, parity, lastFace)) {
      S.best = Array.from(S.path.subarray(0, d1 + d2));
      S.bestLen = d1 + d2;
      if (S.firstOnly) S.stop = true;
      return;
    }
    if (S.stop) return;
  }
}

// Phase 1: enumerate the sequences of exactly `togo` more moves.
function phase1(depth, togo, flip, twist, slice, lastFace) {
  if (++S.nodes > S.limit) {
    S.stop = true;
    return;
  }
  if (togo === 0) {
    // In the subgroup, and the last move is no phase-2 move (that split of
    // the same solution is found from the shorter prefix instead).
    if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[S.path[depth - 1]])) tryPhase2(depth);
    return;
  }
  if (dist1(flip, twist, slice) > togo) return;
  const next = NEXT1[lastFace];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    S.path[depth] = m;
    phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], T.slice[slice * 18 + m], (m / 3) | 0);
    if (S.stop) return;
  }
}

// The search: phase-1 depths ascending, each with its shortest phase-2
// completion.  `maxLen` caps the total length; `nodeLimit` caps the work;
// `firstOnly` stops at the first solution found.  Returns the best move
// list found, or null.
function search(maxLen, nodeLimit, firstOnly) {
  S.nodes = 0;
  S.limit = nodeLimit;
  S.stop = false;
  S.firstOnly = firstOnly;
  S.best = null;
  S.bestLen = maxLen + 1;
  for (let d1 = 0; d1 < S.bestLen && !S.stop; d1++) {
    phase1(0, d1, S.flip0, S.twist0, S.slice0, 6);
  }
  return S.best;
}

// ----------------------------------------------------------------- orientations
// A whole-cube rotation, as its action on 3D directions.  The three used
// here put each of the three axes in the U/D place: identity, a quarter turn
// about the F axis (old L becomes up), and a quarter turn about the R axis
// (old B becomes up).
const DIR = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
const faceOfDir = ([x, y, z]) => {
  for (let i = 0; i < 6; i++) if (DIR[i][0] === x && DIR[i][1] === y && DIR[i][2] === z) return i;
  throw new Error('no face for direction');
};
// 3D position of facelet (face, row, col) on the net.
const faceletPos = (f, r, c) => {
  switch (f) {
    case 0: return [c - 1, 1, r - 1];
    case 1: return [1, 1 - r, 1 - c];
    case 2: return [c - 1, 1 - r, 1];
    case 3: return [c - 1, -1, 1 - r];
    case 4: return [-1, 1 - r, c - 1];
    default: return [1 - c, 1 - r, -1];
  }
};
const rcOnFace = (f, x, y, z) => {
  switch (f) {
    case 0: return [z + 1, x + 1];
    case 1: return [1 - y, 1 - z];
    case 2: return [1 - y, x + 1];
    case 3: return [1 - z, x + 1];
    case 4: return [1 - y, z + 1];
    default: return [1 - y, 1 - x];
  }
};

function makeRotation(fwd, inv) {
  // perm[i]: where old facelet i lands; pi[g]: what old letter g becomes.
  const perm = new Array(54);
  const pi = new Array(6);
  for (let g = 0; g < 6; g++) pi[g] = faceOfDir(fwd(DIR[g]));
  for (let f = 0; f < 6; f++) {
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const p = fwd(faceletPos(f, r, c));
        const f2 = faceOfDir(fwd(DIR[f]));
        const [r2, c2] = rcOnFace(f2, p[0], p[1], p[2]);
        perm[f * 9 + r * 3 + c] = f2 * 9 + r2 * 3 + c2;
      }
    }
  }
  // backFace[g]: the original face a move on new face g turns.
  const backFace = new Array(6);
  for (let g = 0; g < 6; g++) backFace[g] = faceOfDir(inv(DIR[g]));
  return { perm, pi, backFace };
}

const ROTATIONS = [
  makeRotation(([x, y, z]) => [x, y, z], ([x, y, z]) => [x, y, z]),
  makeRotation(([x, y, z]) => [y, -x, z], ([x, y, z]) => [-y, x, z]),
  makeRotation(([x, y, z]) => [x, -z, y], ([x, y, z]) => [x, z, -y]),
];

function rotateFacelets(s, rot) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[rot.perm[i]] = FACES[rot.pi[FACES.indexOf(s[i])]];
  return out.join('');
}
function mapMovesBack(moves, rot) {
  return moves.map((m) => rot.backFace[(m / 3) | 0] * 3 + (m % 3));
}

// ---------------------------------------------------------------------- driver
// Work budget: nodes per orientation for the improvement search.  The
// first-solution pass is uncapped (it is short) and the improvement pass
// stops early once a solution of 18 moves or fewer is found.
const NODES_PER_ORIENTATION = 17000000;
const FIRST_MAX_LEN = 22;
const GOOD_ENOUGH = 18;

function solveCube(facelets) {
  let best = null;
  let bestLen = Infinity;
  for (const rot of ROTATIONS) {
    const turned = rotateFacelets(facelets, rot);
    const cube = cubeFromFacelets(turned);
    if (cube === null) continue;
    const our = new Array(12);
    S.flip0 = flipOf(cube.eo);
    S.twist0 = twistOf(cube.co);
    S.fr0 = permIndex(cube.ep, 12, 8, 11, true, our);
    S.slice0 = (S.fr0 / N_SLICE2) | 0;
    S.cp0 = permIndex(cube.cp, 8, 0, 5, false, our);
    S.urtoul0 = permIndex(cube.ep, 12, 0, 2, false, our);
    S.ubtodf0 = permIndex(cube.ep, 12, 3, 5, false, our);
    S.parity0 = cornerParity(cube.cp);
    // Pass 1: a first solution (uncapped, but bounded in practice).
    let found = search(FIRST_MAX_LEN, 100000000, true);
    if (found === null) found = search(26, 100000000, true);
    if (found === null) found = search(30, 100000000, true);
    if (found !== null) {
      const back = mapMovesBack(found, rot);
      if (back.length < bestLen) {
        best = back;
        bestLen = back.length;
      }
    }
    if (bestLen <= GOOD_ENOUGH) break;
    // Pass 2: improve on the best so far, within the node budget.
    const improved = search(bestLen - 1, NODES_PER_ORIENTATION, false);
    if (improved !== null) {
      const back = mapMovesBack(improved, rot);
      if (back.length < bestLen) {
        best = back;
        bestLen = back.length;
      }
    }
    if (bestLen <= GOOD_ENOUGH) break;
  }
  return best;
}

buildTables();

const IN = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(IN).sort()) {
  const facelets = readFileSync(join(IN, id, 'cube.txt'), 'utf8').trim();
  const moves = solveCube(facelets);
  mkdirSync(join(OUT, id), { recursive: true });
  writeFileSync(join(OUT, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
}
