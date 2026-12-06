# Rubik's Cube Solver — 6 December 2026

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/c/rubiks-cube-solver-01-run-20261206)
[![Rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/mikaelkarlmax/makefun-rubiks-20261206/rank.svg)](https://make.fun/c/rubiks-cube-solver-01-run-20261206)
[![Reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/mikaelkarlmax/makefun-rubiks-20261206/reward.svg)](https://make.fun/c/rubiks-cube-solver-01-run-20261206)

A two-phase (Kociemba) Rubik's Cube solver in a single `main.ts` (Node 22, stdlib only, no network, no clock). One run answers all 10 cubes of a set.

## How it works

- **Phase 1** drives the cube into the subgroup `<U, D, R2, F2, L2, B2>` (corners and edges oriented, middle-slice edges in their slice); **phase 2** finishes inside that subgroup. Both phases are iterative-deepening searches with exact pruning tables built at startup (about 1.3 s).
- **Three pruning tables for phase 1** — flip×slice, twist×slice, and flip×twist (the third is what the house baseline's two tables lack) — plus two combined tables for phase 2.
- **Three axes**: the same search runs on the cube relabeled to each phase axis (U/D, F/B, R/L — a proper face relabeling, an automorphism of the cube group, so a solution of the relabeled cube maps back exactly) and the shortest solution wins. Later axes only have to beat the best so far.
- **Fixed node budget** (10,000,000 search nodes per axis per cube), never the clock, so two runs write byte-identical output. A candidate solution is re-verified by replaying it before it is accepted.

## Practice set (kit round 34540713)

Grade-local score **697,332** of 1,000,000 (10/10 answered, average ~19.1 moves; per-cube: 19, 20, 19, 20, 19, 19, 20, 18, 19, 18), wall about 19.5 s of the 60 s budget. That is above the house baseline (585,405) but below the ~835 paid line seen on the previous run, so this entry is reported honestly as a non-submit by its builder.

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/cube.txt`, writes `/output/<id>/solution.txt` for every instance.
