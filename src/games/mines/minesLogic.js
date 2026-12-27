/**
 * minesLogic.js — Pure math for the Mines instant game (Bust & Win style).
 * Client-side demo only (no real money). For real-money/provider use the
 * RNG/result generation must live on a server (certified), never in the browser.
 */

export const GRID_SIZES = [3, 5, 7, 9];
export const DEFAULT_EDGE = 0.05; // 95% RTP
export const MAX_MINES_CAP = 80;

export function cellCount(gridSize) {
  return gridSize * gridSize;
}

export function maxMines(gridSize) {
  return Math.min(MAX_MINES_CAP, cellCount(gridSize) - 1);
}

export function validConfig(gridSize, mines) {
  return (
    GRID_SIZES.includes(gridSize) &&
    Number.isInteger(mines) &&
    mines >= 1 &&
    mines <= maxMines(gridSize)
  );
}

/** Probability of surviving k safe picks without hitting a mine. */
export function survivalProbability(n, mines, k) {
  const safe = n - mines;
  let p = 1;
  for (let i = 0; i < k; i++) p *= (safe - i) / (n - i);
  return p;
}

/** Multiplier after k safe picks at the given house edge. */
export function multiplierForPicks(n, mines, k, edge = DEFAULT_EDGE) {
  if (k <= 0) return 1;
  return Number((survivalProbability(n, mines, k) ** -1 * (1 - edge)).toFixed(4));
}

/** Full ladder index 0..safe (index = safe picks so far). */
export function multiplierLadder(gridSize, mines, edge = DEFAULT_EDGE) {
  const n = cellCount(gridSize);
  const safe = n - mines;
  const ladder = [];
  for (let k = 0; k <= safe; k++) ladder.push(multiplierForPicks(n, mines, k, edge));
  return ladder;
}

/** Odds (%) the next tile is safe. */
export function nextSafeOdds(n, mines, revealedCount) {
  const remainingTotal = n - revealedCount;
  if (remainingTotal <= 0) return 0;
  const remainingSafe = (n - mines) - revealedCount;
  return Number(((remainingSafe / remainingTotal) * 100).toFixed(1));
}

/** Random grid: true = MINE, false = CANDY (Fisher–Yates, instant). */
export function makeGrid(gridSize, mines) {
  const n = cellCount(gridSize);
  const cells = new Array(n).fill(false);
  for (let i = 0; i < mines; i++) cells[i] = true;
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }
  return cells;
}
