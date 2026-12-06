# makefun-rubiks-cube-solver-20261206

[![Make.fun competition](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![Rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/zieelemental/makefun-rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![Reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/zieelemental/makefun-rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

This is my entry for the "Build the best Rubik's Cube solver, 6 December 2026" bounty ($150 prize): a two-phase Kociemba solver written from scratch in TypeScript (Node 22, standard library only) that answers all 10 cubes of a set in one run, in about 16 seconds of the 60-second wall budget.

## Practice score

Grade-local on the kit's practice set: **697,332** (house baseline two-phase 1.0.0: 585,405 — this entry beats it by 111,927 points). All 10 instances solved, average 19.1 moves (par 14–16), every solution verified by the kit's checker. Two executions reproduce byte-identical output.

## Run it

```bash
# practice set layout: /input/i001..i010 each hold cube.txt
node main.ts   # reads /input, writes /output/<id>/solution.txt
```

## About this entry

This entry was built for the bounty `rubiks-cube-solver-01-run-20261206` ($150 prize). The program `main.ts` is fully deterministic — a fixed node-count search budget, no wall clock, no randomness, no network — and implements the two-phase algorithm with coordinates (twist, flip, slice, corner/edge permutation) and pruning tables computed at runtime by BFS, so the repository carries no lookup tables (26,254 bytes, one file).

Built for [make.fun](https://make.fun/?ref=yxvetxp5&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206).
