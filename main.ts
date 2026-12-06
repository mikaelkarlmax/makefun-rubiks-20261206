// Rubik's Cube solver — two-phase (Kociemba) with three pruning tables, three axes,
// and a fixed node budget per cube. Node 22, stdlib only, no network, no clock:
// every decision is counted in search nodes, so two runs write identical bytes.
//
// How it works: phase 1 drives the cube into the subgroup <U, D, R2, F2, L2, B2>
// (corners and edges oriented, the four middle-slice edges in their slice), phase 2
// finishes inside that subgroup. Phase 1 is pruned by the max of three pair tables
// (flip x slice, twist x slice, flip x twist); phase 2 by two combined tables.
// The same search is run on the cube relabeled to each of the three axes
// (U/D, F/B, R/L as the phase axis) and the shortest solution wins.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';

// The six quarter turns as cubie transforms: for a position `to`, the cubie now
// there came from position cp[to] with orientation change co[to] (corners, mod 3)
// and ep/eo (edges, mod 2). Corner order URF UFL ULB UBR DFR DLF DBL DRB;
// edge order UR UF UL UB DR DF DL DB FR FL BL BR.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
const ID = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
// compose(A, B): apply A, then B.
function compose(A, B) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = A.cp[B.cp[i]]; co[i] = (A.co[B.cp[i]] + B.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = A.ep[B.ep[i]]; eo[i] = (A.eo[B.ep[i]] + B.eo[i]) % 2; }
  return { cp, co, ep, eo };
}
const MOVES = [];
for (let f = 0; f < 6; f++) { let cur = ID; for (let p = 0; p < 3; p++) { cur = compose(cur, BASIC[f]); MOVES.push(cur); } }
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

function newCube() { return { cp: ID.cp.slice(), co: ID.co.slice(), ep: ID.ep.slice(), eo: ID.eo.slice() }; }
function applyCorner(c, t) {
  const cp = new Array(8), co = new Array(8);
  for (let i = 0; i < 8; i++) { cp[i] = c.cp[t.cp[i]]; co[i] = (c.co[t.cp[i]] + t.co[i]) % 3; }
  c.cp = cp; c.co = co;
}
function applyEdge(c, t) {
  const ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 12; i++) { ep[i] = c.ep[t.ep[i]]; eo[i] = (c.eo[t.ep[i]] + t.eo[i]) % 2; }
  c.ep = ep; c.eo = eo;
}
function applyMove(c, m) { const t = MOVES[m]; applyCorner(c, t); applyEdge(c, t); }
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// Facelet string (Kociemba order U R F D L B, nine facelets a face, row by row).
const fidx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fidx('U', 9), fidx('R', 1), fidx('F', 3)], [fidx('U', 7), fidx('F', 1), fidx('L', 3)],
  [fidx('U', 1), fidx('L', 1), fidx('B', 3)], [fidx('U', 3), fidx('B', 1), fidx('R', 3)],
  [fidx('D', 3), fidx('F', 9), fidx('R', 7)], [fidx('D', 1), fidx('L', 9), fidx('F', 7)],
  [fidx('D', 7), fidx('B', 9), fidx('L', 7)], [fidx('D', 9), fidx('R', 9), fidx('B', 7)],
];
const EDGE_FACELET = [
  [fidx('U', 6), fidx('R', 2)], [fidx('U', 8), fidx('F', 2)], [fidx('U', 4), fidx('L', 2)], [fidx('U', 2), fidx('B', 2)],
  [fidx('D', 6), fidx('R', 8)], [fidx('D', 2), fidx('F', 8)], [fidx('D', 4), fidx('L', 8)], [fidx('D', 8), fidx('B', 8)],
  [fidx('F', 6), fidx('R', 4)], [fidx('F', 4), fidx('L', 6)], [fidx('B', 6), fidx('L', 4)], [fidx('B', 4), fidx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = newCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]], col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); c.cp[i] = j; c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}

// ---- combinatorics: a subset coordinate is combination rank * k! + Lehmer rank ----
const CNK = Array.from({ length: 13 }, () => new Array(13).fill(0));
for (let n = 0; n <= 12; n++) { CNK[n][0] = CNK[n][n] = 1; for (let k = 1; k < n; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k]; }
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function decodeComb(comb, n, k, out) {
  let x = k - 1, a = comb;
  for (let j = n - 1; j >= 0; j--) {
    const cc = CNK[j][x + 1];
    if (a - cc >= 0) { out[x] = j; a -= cc; x--; if (x < 0) break; }
  }
  return out;
}
function encodeComb(pos, k) { let a = 0; for (let t = 0; t < k; t++) a += CNK[pos[t]][t + 1]; return a; }
// fromEnd: combination ranked from the last position, so rank 0 puts the subset
// at the last k positions (used for the slice edges: rank 0 = slice slots).
function decodeCombFE(comb, n, k, out) {
  let x = k - 1, a = comb, t = 0;
  for (let j = 0; j < n && t < k; j++) {
    const cc = CNK[n - 1 - j][x + 1];
    if (a - cc >= 0) { out[t++] = j; a -= cc; x--; }
  }
  return out;
}
function encodeCombFE(pos, n, k) { let a = 0; for (let t = 0; t < k; t++) a += CNK[n - 1 - pos[t]][k - t]; return a; }
function decodePerm(rank, k, out) {
  let mask = (1 << k) - 1, r = rank;
  for (let t = 0; t < k; t++) {
    const f = FACT[k - 1 - t], q = (r / f) | 0; r -= q * f;
    let cnt = -1, v = 0;
    for (v = 0; v < k; v++) if (mask & (1 << v)) { cnt++; if (cnt === q) break; }
    out[t] = v; mask &= ~(1 << v);
  }
  return out;
}
function encodePerm(order, k) {
  let r = 0, used = 0;
  for (let t = 0; t < k; t++) {
    let cnt = 0;
    for (let v = 0; v < order[t]; v++) if (!(used & (1 << v))) cnt++;
    used |= (1 << order[t]); r += cnt * FACT[k - 1 - t];
  }
  return r;
}
const twistGet = (c) => { let v = 0; for (let i = 0; i <= 6; i++) v = 3 * v + c.co[i]; return v; };
const flipGet = (c) => { let v = 0; for (let i = 0; i <= 10; i++) v = 2 * v + c.eo[i]; return v; };
function permGet(c, corners, start, end, fromEnd) {
  const perm = corners ? c.cp : c.ep, n = corners ? 8 : 12, k = end - start + 1;
  const ord = new Array(k);
  let x = 0, a = 0;
  if (fromEnd) {
    for (let j = n - 1; j >= 0; j--) if (start <= perm[j] && perm[j] <= end) { a += CNK[n - 1 - j][x + 1]; ord[k - 1 - x] = perm[j] - start; x++; }
  } else {
    for (let j = 0; j < n; j++) if (start <= perm[j] && perm[j] <= end) { a += CNK[j][x + 1]; ord[x] = perm[j] - start; x++; }
  }
  return a * FACT[k] + encodePerm(ord, k);
}
const cornerParity = (c) => { let s = 0; for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++; return s % 2; };

// ---- move tables, computed directly from the move definitions ----
const N_TWIST = 2187, N_FLIP = 2048, N_SLICE1 = 495, N_SLICE2 = 24;
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16]; // phase 2: U D any, R L F B half only
const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++) if (last === 6 || (face !== last && face !== last - 3)) for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  return out;
});
const NEXT2 = Array.from({ length: 7 }, (_, last) => MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3)));
const IN_MOVES2 = new Uint8Array(18); for (const m of MOVES2) IN_MOVES2[m] = 1;
const T = {};

function twistMoveTable() {
  const tab = new Int32Array(N_TWIST * 18);
  const d = new Array(8), nd = new Array(8);
  for (let tw = 0; tw < N_TWIST; tw++) {
    let v = tw; for (let i = 6; i >= 0; i--) { d[i] = v % 3; v = (v / 3) | 0; }
    let s = 0; for (let i = 0; i < 7; i++) s += d[i]; d[7] = (3 - (s % 3)) % 3;
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) {
        const B = BASIC[f];
        for (let i = 0; i < 8; i++) nd[i] = (d[B.cp[i]] + B.co[i]) % 3;
        for (let i = 0; i < 8; i++) d[i] = nd[i];
        let nv = 0; for (let i = 0; i < 7; i++) nv = 3 * nv + d[i];
        tab[tw * 18 + f * 3 + p] = nv;
      }
      v = tw; for (let i = 6; i >= 0; i--) { d[i] = v % 3; v = (v / 3) | 0; }
      s = 0; for (let i = 0; i < 7; i++) s += d[i]; d[7] = (3 - (s % 3)) % 3;
    }
  }
  return tab;
}
function flipMoveTable() {
  const tab = new Int32Array(N_FLIP * 18);
  const d = new Array(12), nd = new Array(12);
  for (let fl = 0; fl < N_FLIP; fl++) {
    let v = fl; for (let i = 10; i >= 0; i--) { d[i] = v % 2; v = (v / 2) | 0; }
    let s = 0; for (let i = 0; i < 11; i++) s += d[i]; d[11] = (2 - (s % 2)) % 2;
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) {
        const B = BASIC[f];
        for (let i = 0; i < 12; i++) nd[i] = (d[B.ep[i]] + B.eo[i]) % 2;
        for (let i = 0; i < 12; i++) d[i] = nd[i];
        let nv = 0; for (let i = 0; i < 11; i++) nv = 2 * nv + d[i];
        tab[fl * 18 + f * 3 + p] = nv;
      }
      v = fl; for (let i = 10; i >= 0; i--) { d[i] = v % 2; v = (v / 2) | 0; }
      s = 0; for (let i = 0; i < 11; i++) s += d[i]; d[11] = (2 - (s % 2)) % 2;
    }
  }
  return tab;
}
const INVCP = [], INVEP = [];
for (let m = 0; m < 18; m++) {
  const ic = new Array(8), ie = new Array(12);
  for (let i = 0; i < 8; i++) ic[MOVES[m].cp[i]] = i;
  for (let i = 0; i < 12; i++) ie[MOVES[m].ep[i]] = i;
  INVCP.push(ic); INVEP.push(ie);
}
function permMoveTable(corners, start, end, fromEnd, sizeCap = 0) {
  const n = corners ? 8 : 12, k = end - start + 1;
  const fullSize = CNK[n][k] * FACT[k];
  const size = sizeCap > 0 ? Math.min(sizeCap, fullSize) : fullSize;
  const tab = new Int32Array(size * 18);
  const invArr = corners ? INVCP : INVEP;
  const pos = new Array(k), ord = new Array(k), npos = new Array(k), nord = new Array(k);
  const dec = fromEnd ? decodeCombFE : decodeComb, enc = fromEnd ? encodeCombFE : encodeComb;
  for (let idx = 0; idx < size; idx++) {
    const comb = (idx / FACT[k]) | 0, prank = idx % FACT[k];
    dec(comb, n, k, pos);
    decodePerm(prank, k, ord);
    for (let m = 0; m < 18; m++) {
      const inv = invArr[m];
      for (let t = 0; t < k; t++) { npos[t] = inv[pos[t]]; nord[t] = ord[t]; }
      for (let a = 1; a < k; a++) {
        const vp = npos[a], vo = nord[a]; let b = a - 1;
        while (b >= 0 && npos[b] > vp) { npos[b + 1] = npos[b]; nord[b + 1] = nord[b]; b--; }
        npos[b + 1] = vp; nord[b + 1] = vo;
      }
      const nc = fromEnd ? enc(npos, n, k) : enc(npos, k);
      tab[idx * 18 + m] = nc * FACT[k] + encodePerm(nord, k);
    }
  }
  return tab;
}

function initTables() {
  if (T.ready) return;
  T.twist = twistMoveTable(); T.flip = flipMoveTable();
  T.FRtoBR = permMoveTable(false, 8, 11, true);
  T.URFtoDLF = permMoveTable(true, 0, 5, false);
  // URtoDF is only used inside phase 2 (states in the subgroup: the six edges sit
  // in the eight non-slice slots, so the index stays below C(8,6)*720 = 20160).
  T.URtoDF = permMoveTable(false, 0, 5, false, 20160);
  T.URtoUL = permMoveTable(false, 0, 2, false);
  T.UBtoDF = permMoveTable(false, 3, 5, false);
  // Merge: URtoUL x UBtoDF -> URtoDF. Both factors stay below 336 inside the
  // subgroup (their edges sit in the eight non-slice slots), so 336 x 336 is exact.
  T.merge = new Int32Array(336 * 336);
  {
    const posA = new Array(3), ordA = new Array(3), posB = new Array(3), ordB = new Array(3);
    const pos = new Array(6), ord = new Array(6);
    for (let x = 0; x < 336; x++) for (let y = 0; y < 336; y++) {
      decodeComb((x / 6) | 0, 12, 3, posA); decodePerm(x % 6, 3, ordA);
      decodeComb((y / 6) | 0, 12, 3, posB); decodePerm(y % 6, 3, ordB);
      let ok = true, a = 0, b = 0;
      for (let p = 0; p < 12; p++) {
        if (a < 3 && posA[a] === p) { pos[a + b] = p; ord[a + b] = ordA[a]; a++; }
        else if (b < 3 && posB[b] === p) { pos[a + b] = p; ord[a + b] = 3 + ordB[b]; b++; }
      }
      if (a !== 3 || b !== 3) ok = false;
      for (let i = 0; i < 3 && ok; i++) for (let j = 0; j < 3; j++) if (posA[i] === posB[j]) ok = false;
      T.merge[x * 336 + y] = ok ? encodeComb(pos, 6) * 720 + encodePerm(ord, 6) : -1;
    }
  }
  // Slice move table (495 x 18) and phase-2 slice-permutation moves (24 x 10).
  const sliceMove = new Int16Array(N_SLICE1 * 18);
  for (let s = 0; s < N_SLICE1; s++) for (let m = 0; m < 18; m++) sliceMove[s * 18 + m] = (T.FRtoBR[s * 24 * 18 + m] / 24) | 0;
  T.sliceMove = sliceMove;
  const frPerm2 = new Int16Array(24 * 10);
  for (let s = 0; s < 24; s++) for (let mi = 0; mi < 10; mi++) frPerm2[s * 10 + mi] = T.FRtoBR[s * 18 + MOVES2[mi]];
  T.frPerm2 = frPerm2;
  // Pruning tables by queue BFS (exact distances in the projected spaces).
  {
    const size = N_SLICE1 * N_FLIP, tb = new Uint8Array(size).fill(255); tb[0] = 0;
    const q = new Int32Array(size); let qh = 0, qt = 0; q[qt++] = 0;
    const flipT = T.flip, slT = sliceMove;
    while (qh < qt) {
      const i = q[qh++], d = tb[i] + 1, f = (i / N_SLICE1) | 0, s = i % N_SLICE1, f18 = f * 18, s18 = s * 18;
      for (let m = 0; m < 18; m++) { const j = flipT[f18 + m] * N_SLICE1 + slT[s18 + m]; if (tb[j] === 255) { tb[j] = d; q[qt++] = j; } }
    }
    T.sliceFlip = tb;
  }
  {
    const size = N_SLICE1 * N_TWIST, tb = new Uint8Array(size).fill(255); tb[0] = 0;
    const q = new Int32Array(size); let qh = 0, qt = 0; q[qt++] = 0;
    const twT = T.twist, slT = sliceMove;
    while (qh < qt) {
      const i = q[qh++], d = tb[i] + 1, tw = (i / N_SLICE1) | 0, s = i % N_SLICE1, w18 = tw * 18, s18 = s * 18;
      for (let m = 0; m < 18; m++) { const j = twT[w18 + m] * N_SLICE1 + slT[s18 + m]; if (tb[j] === 255) { tb[j] = d; q[qt++] = j; } }
    }
    T.sliceTwist = tb;
  }
  {
    const size = N_TWIST * N_FLIP, tb = new Uint8Array(size).fill(255); tb[0] = 0;
    const q = new Int32Array(size); let qh = 0, qt = 0; q[qt++] = 0;
    const twT = T.twist, flT = T.flip;
    while (qh < qt) {
      const i = q[qh++], d = tb[i] + 1, fl = (i / N_TWIST) | 0, tw = i % N_TWIST, f18 = fl * 18, w18 = tw * 18;
      for (let m = 0; m < 18; m++) { const j = flT[f18 + m] * N_TWIST + twT[w18 + m]; if (tb[j] === 255) { tb[j] = d; q[qt++] = j; } }
    }
    T.twistFlip = tb;
  }
  const mkPhase2 = (permT) => {
    const size = N_SLICE2 * 20160 * 2, tb = new Uint8Array(size).fill(255); tb[0] = 0;
    const q = new Int32Array(size); let qh = 0, qt = 0; q[qt++] = 0;
    while (qh < qt) {
      const i = q[qh++], d = tb[i] + 1, p = i % 2, s = ((i / 2) | 0) % N_SLICE2, c = ((i / 2 / N_SLICE2) | 0), c18 = c * 18, s10 = s * 10;
      for (let mi = 0; mi < 10; mi++) {
        const m = MOVES2[mi];
        const j = (permT[c18 + m] * N_SLICE2 + frPerm2[s10 + mi]) * 2 + PARITY_MOVE[p][m];
        if (tb[j] === 255) { tb[j] = d; q[qt++] = j; }
      }
    }
    return tb;
  };
  T.sliceURFtoDLFParity = mkPhase2(T.URFtoDLF);
  T.sliceURtoDFParity = mkPhase2(T.URtoDF);
  T.ready = true;
}

// ---- the search: iterative-deepening phase 1, IDA* phase 2, node budget ----
const NODES_PER_AXIS = 10000000;
function solve(cube, { maxLength = 22, nodes = Infinity } = {}) {
  initTables();
  const flip0 = flipGet(cube), twist0 = twistGet(cube);
  const frtobr0 = permGet(cube, false, 8, 11, true), slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube), urftodlf0 = permGet(cube, true, 0, 5, false);
  const urtoul0 = permGet(cube, false, 0, 2, false), ubtodf0 = permGet(cube, false, 3, 5, false);
  const path = new Int8Array(64);
  let best = null, bestLen = maxLength + 1, spent = 0, stop = false;
  const dist1 = (flip, twist, slice) => {
    const a = T.sliceFlip[N_SLICE1 * flip + slice], b = T.sliceTwist[N_SLICE1 * twist + slice], c = T.twistFlip[N_TWIST * flip + twist];
    return a > b ? (a > c ? a : c) : (b > c ? b : c);
  };
  const dist2 = (urtodf, urftodlf, frtobr, parity) =>
    Math.max(T.sliceURtoDFParity[(N_SLICE2 * urtodf + frtobr) * 2 + parity], T.sliceURFtoDLFParity[(N_SLICE2 * urftodlf + frtobr) * 2 + parity]);
  function phase2(depth, togo, urtodf, urftodlf, frtobr, parity, last) {
    if (++spent > nodes) { stop = true; return false; }
    if (togo === 0) return dist2(urtodf, urftodlf, frtobr, parity) === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k]; path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.URtoDF[urtodf * 18 + m], T.URFtoDLF[urftodlf * 18 + m], T.FRtoBR[frtobr * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }
  function startPhase2(d1) {
    let urftodlf = urftodlf0, frtobr = frtobr0, parity = parity0, urtoul = urtoul0, ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.URFtoDLF[urftodlf * 18 + m]; frtobr = T.FRtoBR[frtobr * 18 + m]; parity = PARITY_MOVE[parity][m];
      urtoul = T.URtoUL[urtoul * 18 + m]; ubtodf = T.UBtoDF[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2)); bestLen = d1 + d2; return;
      }
      if (stop) return;
    }
  }
  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodes) { stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k]; path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], T.sliceMove[slice * 18 + m], (m / 3) | 0);
      if (stop) return;
    }
  }
  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: spent };
}

// ---- face relabeling (an automorphism of the cube group): sigma maps each old
// face index to a new one and must preserve opposite pairs (come from a rotation).
// Relabeling a state: positions and cubies move to the positions/cubies with the
// relabeled faces; orientations are tracked through the U/D sticker (corners) and
// the edge's primary sticker (edges). relabel(solved) = solved, and a solution of
// the relabeled cube maps back through the inverse relabeling.
const faceOf = (fi) => (fi / 9) | 0;
function faceSetKey(faces) { return faces.slice().sort((a, b) => a - b).join(','); }
const CORNER_FACESET = CORNER_FACELET.map((fl) => fl.map(faceOf));
const EDGE_FACESET = EDGE_FACELET.map((fl) => fl.map(faceOf));
const CORNER_POS_BY_FACES = {};
const EDGE_POS_BY_FACES = {};
for (let p = 0; p < 8; p++) CORNER_POS_BY_FACES[faceSetKey(CORNER_FACESET[p])] = p;
for (let p = 0; p < 12; p++) EDGE_POS_BY_FACES[faceSetKey(EDGE_FACESET[p])] = p;
const CORNER_CUBIE_BY_COLORS = {};
const EDGE_CUBIE_BY_COLORS = {};
for (let c = 0; c < 8; c++) CORNER_CUBIE_BY_COLORS[faceSetKey([...CORNER_COLOR[c]].map((ch) => FACES.indexOf(ch)))] = c;
for (let e = 0; e < 12; e++) EDGE_CUBIE_BY_COLORS[faceSetKey([...EDGE_COLOR[e]].map((ch) => FACES.indexOf(ch)))] = e;
function relabelCube(c, sigma) {
  const sigmaInv = new Array(6);
  for (let f = 0; f < 6; f++) sigmaInv[sigma[f]] = f;
  const out = newCube();
  const posC = new Array(8), cubC = new Array(8), posE = new Array(12), cubE = new Array(12);
  for (let p = 0; p < 8; p++) {
    posC[p] = CORNER_POS_BY_FACES[faceSetKey(CORNER_FACESET[p].map((f) => sigma[f]))];
    cubC[p] = CORNER_CUBIE_BY_COLORS[faceSetKey([...CORNER_COLOR[p]].map((ch) => sigma[FACES.indexOf(ch)]))];
  }
  for (let p = 0; p < 12; p++) {
    posE[p] = EDGE_POS_BY_FACES[faceSetKey(EDGE_FACESET[p].map((f) => sigma[f]))];
    cubE[p] = EDGE_CUBIE_BY_COLORS[faceSetKey([...EDGE_COLOR[p]].map((ch) => sigma[FACES.indexOf(ch)]))];
  }
  for (let p = 0; p < 8; p++) {
    const q = posC[p];
    out.cp[q] = cubC[c.cp[p]];
    const cols = CORNER_COLOR[c.cp[p]];
    let nStar = -1;
    for (let n = 0; n < 3; n++) { const ci = FACES.indexOf(cols[n]); if (ci === sigmaInv[0] || ci === sigmaInv[3]) { nStar = n; break; } }
    const fStar = faceOf(CORNER_FACELET[p][(nStar + c.co[p]) % 3]);
    const targetFace = sigma[fStar];
    for (let k = 0; k < 3; k++) if (faceOf(CORNER_FACELET[q][k]) === targetFace) { out.co[q] = k; break; }
  }
  for (let p = 0; p < 12; p++) {
    const q = posE[p];
    const ePrime = cubE[c.ep[p]];
    out.ep[q] = ePrime;
    const prim = FACES.indexOf(EDGE_COLOR[ePrime][0]);
    const origColor = sigmaInv[prim];
    const n = EDGE_COLOR[c.ep[p]][0] === FACES[origColor] ? 0 : 1;
    const gStar = faceOf(EDGE_FACELET[p][(n + c.eo[p]) % 2]);
    const targetFace = sigma[gStar];
    for (let k = 0; k < 2; k++) if (faceOf(EDGE_FACELET[q][k]) === targetFace) { out.eo[q] = k; break; }
  }
  return out;
}
function relabelMove(m, sigma) { return sigma[(m / 3) | 0] * 3 + (m % 3); }
function invertSigma(sigma) { const inv = new Array(6); for (let f = 0; f < 6; f++) inv[sigma[f]] = f; return inv; }
// The three phase axes as relabelings (proper rotations) taking each axis to U/D.
const AXIS_SIGMAS = [
  [0, 1, 2, 3, 4, 5],
  [2, 1, 3, 5, 4, 0],
  [1, 3, 2, 4, 0, 5],
];

// ---- driver: one run over the whole set, fixed node budget, deterministic ----
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initTables();
for (const id of readdirSync(I).sort()) {
  const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(text);
  let bestMoves = null;
  if (cube !== null) {
    for (let a = 0; a < AXIS_SIGMAS.length; a++) {
      const sigma = AXIS_SIGMAS[a];
      const relabeled = relabelCube(cube, sigma);
      const maxLength = bestMoves ? bestMoves.length - 1 : 22;
      const { moves } = solve(relabeled, { maxLength, nodes: NODES_PER_AXIS });
      if (moves && (!bestMoves || moves.length < bestMoves.length)) {
        const candidate = moves.map((mv) => relabelMove(mv, invertSigma(sigma)));
        const check = fromFacelets(text);
        for (const m of candidate) applyMove(check, m);
        if (isSolved(check)) bestMoves = candidate;
      }
      if (bestMoves && bestMoves.length <= 14) break;
    }
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (bestMoves ?? []).map(moveName).join(' ') + '\n');
}
