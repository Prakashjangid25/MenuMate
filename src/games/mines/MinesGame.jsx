import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  GRID_SIZES,
  cellCount,
  maxMines,
  validConfig,
  multiplierLadder,
  nextSafeOdds,
  makeGrid,
} from './minesLogic.js';

const K_BALANCE = 'menumate_mines_balance';
const K_START = 'menumate_mines_start';
const K_HISTORY = 'menumate_mines_history';

const load = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key);
    return raw !== null ? JSON.parse(raw) : fallback;
  } catch { return fallback; }
};
const save = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
};

const RTP_OPTIONS = [
  { label: '95%', edge: 0.05 },
  { label: '97%', edge: 0.03 },
  { label: '90%', edge: 0.10 },
];
const AUTO_CO_OPTIONS = [
  { label: 'Off', value: 0 },
  { label: '2x', value: 2 },
  { label: '3x', value: 3 },
  { label: '5x', value: 5 },
  { label: '10x', value: 10 },
];

export default function MinesGame() {
  const [gridSize, setGridSize] = useState(5);
  const [mines, setMines] = useState(5);
  const [bet, setBet] = useState(100);
  const [startAmount, setStartAmount] = useState(1000);
  const [balance, setBalance] = useState(() => load(K_BALANCE, 1000));
  const [edge, setEdge] = useState(0.05);
  const [autoCo, setAutoCo] = useState(0);
  const [autoRounds, setAutoRounds] = useState(0); // 0 = off
  const [roundsLeft, setRoundsLeft] = useState(0);
  const [turbo, setTurbo] = useState(false);
  const [pattern, setPattern] = useState([]);

  const [status, setStatus] = useState('idle'); // idle | playing | won | lost
  const [grid, setGrid] = useState([]);
  const [revealed, setRevealed] = useState([]);
  const [multiplier, setMultiplier] = useState(1);
  const [lastRound, setLastRound] = useState(null); // { type, bet, payout, mult }
  const [history, setHistory] = useState(() => load(K_HISTORY, []));

  const autoTimer = useRef(null);

  const safeCount = cellCount(gridSize) - mines;
  const ladder = useMemo(() => multiplierLadder(gridSize, mines, edge), [gridSize, mines, edge]);
  const playing = status === 'playing';
  const odds = playing ? nextSafeOdds(cellCount(gridSize), mines, revealed.length) : 0;
  const potentialWin = playing ? Number((bet * multiplier).toFixed(2)) : 0;

  useEffect(() => { save(K_BALANCE, balance); }, [balance]);
  useEffect(() => { save(K_HISTORY, history.slice(0, 15)); }, [history]);
  useEffect(() => () => { if (autoTimer.current) clearTimeout(autoTimer.current); }, []);

  // Clamp mines when the grid changes
  useEffect(() => {
    setMines(m => Math.min(m, maxMines(gridSize)));
  }, [gridSize]);

  // Clear pattern whenever grid/mines/turbo changes
  useEffect(() => { setPattern([]); }, [gridSize, mines, turbo]);

  const pushHistory = (entry) => {
    setHistory(h => [{ id: Date.now(), ...entry }, ...h].slice(0, 15));
  };

  const finishRound = (type, payout) => {
    setLastRound({ type, bet, payout, mult: multiplier });
    pushHistory({ type, bet, payout, mult: multiplier });
    setStatus(type);
    // Autoplay: schedule next round quickly (fast, 250ms)
    if (roundsLeft > 0) {
      setRoundsLeft(r => r - 1);
      autoTimer.current = setTimeout(() => {
        setStatus('idle');
        startRound(true);
      }, 250);
    } else {
      setRoundsLeft(0);
    }
  };

  const startRound = (fromAuto = false) => {
    const b = Number(bet) || 0;
    if (!validConfig(gridSize, mines)) return;
    if (b <= 0 || b > balance) {
      if (!fromAuto) alert('Invalid bet or insufficient balance.');
      setRoundsLeft(0);
      return;
    }
    if (turbo) {
      if (pattern.length === 0) {
        if (!fromAuto) alert('Turbo mode: pehle tiles select karo (pattern).');
        return;
      }
      const safeCheck = pattern.filter(i => i >= cellCount(gridSize));
      if (safeCheck.length > 0) return;
    }
    setBalance(bal => Number((bal - b).toFixed(2)));
    setGrid(makeGrid(gridSize, mines));
    setRevealed([]);
    setMultiplier(1);
    setLastRound(null);
    if (turbo) {
      // Turbo: reveal all selected tiles instantly, resolve immediately
      const hits = pattern.filter(idx => grid[idx]);
      if (hits.length > 0) {
        const all = grid.map((_, i) => i);
        setRevealed(all);
        finishRound('lost', 0);
      } else {
        setRevealed(pattern);
        const m = ladder[pattern.length];
        setMultiplier(m);
        const payout = Number((b * m).toFixed(2));
        setBalance(bal => Number((bal + payout).toFixed(2)));
        finishRound('won', payout);
      }
      return;
    }
    setStatus('playing');
  };

  const togglePattern = (idx) => {
    if (playing) return;
    setPattern(p => p.includes(idx) ? p.filter(i => i !== idx) : [...p, idx]);
  };

  const cashOut = (fromAuto = false) => {
    if (!playing) return;
    const payout = Number((bet * multiplier).toFixed(2));
    setBalance(bal => Number((bal + payout).toFixed(2)));
    finishRound('won', payout);
    if (fromAuto) { /* noop */ }
  };

  const revealTile = (idx) => {
    if (!playing || revealed.includes(idx)) return;
    if (grid[idx]) {
      // Mine hit — reveal everything instantly, no delay
      const all = grid.map((_, i) => i);
      setRevealed(all);
      finishRound('lost', 0);
      return;
    }
    const next = [...revealed, idx];
    setRevealed(next);
    const m = ladder[next.length];
    setMultiplier(m);
    if (autoCo > 0 && m >= autoCo) {
      cashOut(true);
      return;
    }
    if (next.length === safeCount) {
      // Full clear — auto collect max win
      cashOut(true);
    }
  };

  const startAutoplay = () => {
    const n = Number(autoRounds) || 0;
    if (n <= 0 || playing) return;
    setRoundsLeft(n);
    startRound();
  };

  const stopAutoplay = () => {
    if (autoTimer.current) clearTimeout(autoTimer.current);
    setRoundsLeft(0);
  };

  const resetBalance = () => {
    if (playing) return;
    setBalance(Number(startAmount) || 0);
  };

  const gridStyle = { gridTemplateColumns: `repeat(${gridSize}, minmax(0,1fr))` };

  const btnBase = 'w-full py-3 rounded-xl text-sm font-black tracking-wide transition-transform active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer';

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 text-slate-100 font-sans p-4 md:p-6">
      <div className="max-w-md mx-auto space-y-4">

        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-black tracking-tight">Mines</h1>
            <p className="text-[11px] text-slate-400">Bust &amp; Win style demo — instant reveal</p>
          </div>
          <span className="text-[10px] font-bold uppercase tracking-wider bg-fuchsia-500/10 text-fuchsia-300 border border-fuchsia-500/30 px-2.5 py-1 rounded-full">
            18+ · Demo only
          </span>
        </div>

        {/* Balance */}
        <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4 flex items-center justify-between">
          <div>
            <p className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">Balance (demo coins)</p>
            <p className="text-3xl font-black text-emerald-300 font-mono">₹{Number(balance).toFixed(2)}</p>
          </div>
          <div className="flex flex-col gap-1.5 items-end">
            <div className="flex gap-1.5">
              <input
                type="number"
                min={0}
                value={startAmount}
                onChange={e => setStartAmount(e.target.value)}
                className="w-28 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-center font-mono focus:outline-none focus:border-fuchsia-500"
                placeholder="Start coins"
              />
              <button type="button" onClick={resetBalance} disabled={playing} className="px-3 py-2 bg-slate-800 hover:bg-slate-700 rounded-xl text-xs font-bold transition-colors disabled:opacity-40 cursor-pointer">
                Set
              </button>
            </div>
            <p className="text-[10px] text-slate-500">Khud choose karo — 1000 se zyada bhi</p>
          </div>
        </div>

        {/* Settings */}
        <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4 space-y-3">
          {/* Turbo mode toggle */}
          <div className="flex items-center justify-between bg-slate-950/60 border border-slate-800 rounded-xl px-3 py-2.5">
            <div>
              <p className="text-xs font-black text-slate-200">Turbo Mode 🚀</p>
              <p className="text-[10px] text-slate-500">Pehle tiles select karo, phir ek saath reveal</p>
            </div>
            <button
              type="button"
              onClick={() => setTurbo(t => !t)}
              className={`relative w-14 h-7 rounded-full transition-colors cursor-pointer ${turbo ? 'bg-fuchsia-500' : 'bg-slate-700'}`}
            >
              <span className={`absolute top-0.5 w-6 h-6 rounded-full bg-white shadow transition-all ${turbo ? 'left-[30px]' : 'left-0.5'}`} />
            </button>
          </div>

          <div>
            <p className="text-[10px] uppercase tracking-wider text-slate-400 font-bold mb-1.5">Grid Size</p>
            <div className="grid grid-cols-4 gap-1.5">
              {GRID_SIZES.map(s => (
                <button
                  key={s}
                  type="button"
                  onClick={() => { if (!playing) setGridSize(s); }}
                  disabled={playing}
                  className={`py-2 rounded-xl text-xs font-bold transition-all cursor-pointer disabled:opacity-40 ${gridSize === s ? 'bg-fuchsia-500 text-white shadow-lg shadow-fuchsia-500/20' : 'bg-slate-800 hover:bg-slate-700 text-slate-300'}`}
                >
                  {s}x{s}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-400 font-bold mb-1.5">Mines</p>
              <select
                value={mines}
                onChange={e => { if (!playing) setMines(Number(e.target.value)); }}
                disabled={playing}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm font-mono focus:outline-none focus:border-fuchsia-500 disabled:opacity-40"
              >
                {Array.from({ length: maxMines(gridSize) }, (_, i) => i + 1).map(m => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-400 font-bold mb-1.5">Bet Amount</p>
              <input
                type="number"
                min={1}
                value={bet}
                onChange={e => setBet(e.target.value)}
                disabled={playing}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm font-mono focus:outline-none focus:border-fuchsia-500 disabled:opacity-40"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-400 font-bold mb-1.5">RTP (house edge)</p>
              <select
                value={edge}
                onChange={e => { if (!playing) setEdge(Number(e.target.value)); }}
                disabled={playing}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm font-mono focus:outline-none focus:border-fuchsia-500 disabled:opacity-40"
              >
                {RTP_OPTIONS.map(o => (
                  <option key={o.label} value={o.edge}>{o.label}</option>
                ))}
              </select>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-400 font-bold mb-1.5">Auto Cash-out</p>
              <select
                value={autoCo}
                onChange={e => setAutoCo(Number(e.target.value))}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm font-mono focus:outline-none focus:border-fuchsia-500"
              >
                {AUTO_CO_OPTIONS.map(o => (
                  <option key={o.label} value={o.value}>{o.label}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Autoplay */}
          <div className="flex items-end gap-3 pt-1">
            <div className="flex-1">
              <p className="text-[10px] uppercase tracking-wider text-slate-400 font-bold mb-1.5">Autoplay rounds (0 = off)</p>
              <input
                type="number"
                min={0}
                max={200}
                value={autoRounds}
                onChange={e => setAutoRounds(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm font-mono focus:outline-none focus:border-fuchsia-500"
              />
            </div>
            <button type="button" onClick={startAutoplay} disabled={playing || (Number(autoRounds) || 0) <= 0} className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 rounded-xl text-xs font-black transition-colors disabled:opacity-40 cursor-pointer">
              ▶ Auto Start
            </button>
            <button type="button" onClick={stopAutoplay} disabled={roundsLeft === 0} className="px-4 py-2.5 bg-rose-600/80 hover:bg-rose-500 rounded-xl text-xs font-black transition-colors disabled:opacity-40 cursor-pointer">
              ⏹ Stop
            </button>
          </div>
          {roundsLeft > 0 && (
            <p className="text-[11px] text-emerald-300 font-semibold">Autoplay active — {roundsLeft} rounds left</p>
          )}
        </div>

        {/* Status / Live numbers */}
        <div className="grid grid-cols-3 gap-2">
          <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-3 text-center">
            <p className="text-[9px] uppercase tracking-wider text-slate-400 font-bold">Multiplier</p>
            <p className="text-xl font-black text-fuchsia-300 font-mono">×{multiplier.toFixed(2)}</p>
          </div>
          <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-3 text-center">
            <p className="text-[9px] uppercase tracking-wider text-slate-400 font-bold">Potential Win</p>
            <p className="text-xl font-black text-emerald-300 font-mono">₹{potentialWin.toFixed(2)}</p>
          </div>
          <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-3 text-center">
            <p className="text-[9px] uppercase tracking-wider text-slate-400 font-bold">Next Safe</p>
            <p className="text-xl font-black text-slate-200 font-mono">{playing ? `${odds}%` : '—'}</p>
          </div>
        </div>

        {/* Board */}
        <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-3">
          <div className="grid gap-1.5" style={gridStyle}>
            {grid.map((isMine, idx) => {
              const opened = revealed.includes(idx);
              const showMine = opened && isMine;
              const showCandy = opened && !isMine;
              const selected = turbo && !playing && pattern.includes(idx);
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => { if (turbo && !playing) togglePattern(idx); else revealTile(idx); }}
                  disabled={playing ? opened : turbo ? false : true}
                  className={`aspect-square rounded-lg flex items-center justify-center text-lg md:text-2xl transition-colors duration-75 cursor-pointer select-none ${
                    selected
                      ? 'bg-fuchsia-500/25 border-2 border-fuchsia-400'
                      : showMine
                        ? 'bg-rose-600/80 border border-rose-500'
                        : showCandy
                          ? 'bg-emerald-500/15 border border-emerald-500/40'
                          : 'bg-slate-800 hover:bg-slate-700 border border-slate-700 active:scale-95'
                  } ${!playing && !selected ? 'cursor-default' : ''}`}
                >
                  {showMine ? '💣' : showCandy ? '🍬' : selected ? '✦' : ''}
                </button>
              );
            })}
          </div>
        </div>

        {/* Actions */}
        <div className="space-y-2">
          {!playing ? (
            <button
              type="button"
              onClick={() => startRound()}
              disabled={turbo && pattern.length === 0}
              className={`${btnBase} bg-fuchsia-600 hover:bg-fuchsia-500 shadow-lg shadow-fuchsia-500/20`}
            >
              {turbo
                ? pattern.length > 0
                  ? `Place Bet & Reveal (${pattern.length} tiles)`
                  : 'Pehle tiles select karo (✦)'
                : status === 'won' || status === 'lost' ? 'New Round' : 'Place Bet'}
            </button>
          ) : (
            <button type="button" onClick={() => cashOut()} className={`${btnBase} bg-emerald-600 hover:bg-emerald-500 shadow-lg shadow-emerald-500/20`}>
              💰 Cash Out — ₹{potentialWin.toFixed(2)}
            </button>
          )}
        </div>

        {/* Last round result */}
        {lastRound && status !== 'playing' && (
          <div className={`rounded-2xl border p-4 text-center ${lastRound.type === 'won' ? 'bg-emerald-500/10 border-emerald-500/30' : 'bg-rose-500/10 border-rose-500/30'}`}>
            <p className={`text-lg font-black ${lastRound.type === 'won' ? 'text-emerald-300' : 'text-rose-300'}`}>
              {lastRound.type === 'won' ? `🎉 Won ₹${Number(lastRound.payout).toFixed(2)} at ×${lastRound.mult.toFixed(2)}` : '💥 Mine hit — bet lost'}
            </p>
            <p className="text-[11px] text-slate-400 mt-1">Bet ₹{Number(lastRound.bet).toFixed(2)}</p>
          </div>
        )}

        {/* History */}
        {history.length > 0 && (
          <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4">
            <p className="text-[10px] uppercase tracking-wider text-slate-400 font-bold mb-2">Recent Rounds</p>
            <div className="space-y-1">
              {history.slice(0, 8).map(h => (
                <div key={h.id} className="flex items-center justify-between text-xs">
                  <span className={h.type === 'won' ? 'text-emerald-300' : 'text-rose-300'}>
                    {h.type === 'won' ? 'WIN' : 'LOSS'}
                  </span>
                  <span className="text-slate-400 font-mono">₹{Number(h.bet).toFixed(2)} bet</span>
                  <span className="text-slate-400 font-mono">×{Number(h.mult).toFixed(2)}</span>
                  <span className={`font-mono font-bold ${h.type === 'won' ? 'text-emerald-300' : 'text-rose-300'}`}>
                    {h.type === 'won' ? `+₹${Number(h.payout).toFixed(2)}` : '₹0.00'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <p className="text-center text-[10px] text-slate-500 leading-relaxed">
          Demo game — koi real money nahi. RNG client-side hai (practice ke liye).<br />
          Real/provider deployment ke liye server-side certified RNG zaroori hai. 18+.
        </p>
      </div>
    </div>
  );
}
