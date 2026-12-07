// BTC Ledger bot: drawdown-first trend following on BTC-quoted 15-minute candles.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON candle line in on stdin, exactly one JSON decision
// line out on stdout, in lockstep. Prices are pBTC (10^-12 BTC) per whole unit. A buy/sell of N
// moves N% of total holdings, fills at the asset's next open with a 0.3% fee, and every position
// left at the end is sold at its latest close with the same fee. The score is the final BTC times
// one minus the worst drawdown of the equity curve, so this bot is built around one idea: take
// confirmed trends with real size, and keep the equity curve's worst dip shallow.
//
// How it decides (see STRATEGY.md for the full description):
//   - It mirrors the ledger itself (BTC balance, positions, pending fills) from the candle lines
//     alone, in exact integer pBTC arithmetic, so its sizing and stops track the real account.
//   - Entry: EMA12 above EMA32, close above EMA32, 16-candle momentum over +1%, and 24-candle
//     return volatility under 0.8%; or a close above the previous 24 closes' high with the EMA
//     trend up. Entries are 20% of holdings, scaled in by another 20% at +1% and +2.5% profit.
//   - Exit: a 2.5% hard stop under the average entry fill, or a 5% trailing stop under the best
//     close since entry, whichever is higher. No averaging down, no martingale.
//   - Drawdown guard: past 3% equity drawdown it sells losing positions, caps winners' trailing
//     stop at 2%, and only allows strong breakout entries; past 4.5% it sells everything. The
//     guard relaxes again as equity recovers. After two losing exits the entry bar rises; after
//     three, only strong breakouts may enter.
//   - If no trade has filled by step 216 of 288, it takes one minimal 20% trade in the asset with
//     the best 32-candle momentum, so the entry always carries a filled trade of its own.
//
// Deterministic: no randomness, no clock, no network, no file reads. One file, no imports,
// erasable TypeScript (Node 22 runs it as it is). Lines are split on "\n" alone; every line read
// is answered, a line it cannot read with a hold.

const STEP_MS = 15 * 60_000;
const QTY_PER_UNIT = 10n ** 12n;
const START_PBTC = 10n ** 12n;
const ENTRY_CUTOFF = 276; // of 288 steps: no new entries in the last 12 steps
const SNIPER_STEP = 216;
const SIZE_PCT = 20;
const MAX_POSITIONS = 3;
const COOLDOWN = 4;
const EMA_FAST = 12;
const EMA_SLOW = 32;
const MOM_LOOK = 16;
const MOM_MIN = 0.01;
const BREAKOUT_LOOK = 24;
const VOL_CAP = 0.008;
const STOP = 0.025;
const TRAIL = 0.05;
const ADD_AT = [0.01, 0.025];
const DD_TIER = 0.02; // past this drawdown the entry bar rises
const DD_GUARD = 0.03; // past this: sell losers, breakout-only entries
const DD_GUARD2 = 0.045; // past this: sell everything

const value = (qty: bigint, price: bigint): bigint => (qty * price) / QTY_PER_UNIT;
const afterFee = (x: bigint): bigint => (x * 9970n) / 10000n;

interface AssetState {
  closes: number[]; // BTC-quoted closes as floats (pBTC / 1e12), for indicators only
  emaFast: number;
  emaSlow: number;
  qty: bigint; // position size in 10^-12 units
  entryPrice: bigint; // average fill price, pBTC
  peakClose: number; // best close since entry (float)
  adds: number;
  pending: { side: 'buy' | 'sell'; amount: bigint; t: number } | null;
  lastExitStep: number;
  latestClose: bigint;
  lossStreak: number;
  entrySpend: bigint; // pBTC spent on the open position
  exitProceeds: bigint; // pBTC received closing it
}

const assets = new Map<string, AssetState>();
let btc = START_PBTC;
let step = 0;
let firstT = -1;
let equityPeak = 1;
let filledTrades = 0;
let losingExits = 0;
let sniperDone = false;
const kFast = 2 / (EMA_FAST + 1);
const kSlow = 2 / (EMA_SLOW + 1);

function stateOf(asset: string): AssetState {
  let s = assets.get(asset);
  if (s === undefined) {
    s = {
      closes: [], emaFast: 0, emaSlow: 0, qty: 0n, entryPrice: 0n, peakClose: 0,
      adds: 0, pending: null, lastExitStep: -1000, latestClose: 0n,
      lossStreak: 0, entrySpend: 0n, exitProceeds: 0n,
    };
    assets.set(asset, s);
  }
  return s;
}

/** Total holdings: BTC balance plus every position at its latest close, no fee. */
function equity(): bigint {
  let e = btc;
  for (const s of assets.values()) if (s.qty > 0n && s.latestClose > 0n) e += value(s.qty, s.latestClose);
  return e;
}

const HOLD = '{"action":"hold"}';

function decide(line: string): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' || asset.length === 0 || !Number.isSafeInteger(t) ||
    typeof open !== 'string' || typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) || !/^[0-9]{1,20}$/.test(close)
  ) return HOLD;
  const o = BigInt(open);
  const k = BigInt(close);
  if (o === 0n || k === 0n) return HOLD;
  const tt = t as number;

  const s = stateOf(asset);
  // The step index comes from the close time itself, not from counting lines: a step with no
  // BTC candle sends no lines at all, and the replay still counts it, so the entry cutoff and
  // the sniper step must be read off the clock to stay aligned with the replay's steps.
  if (firstT === -1) firstT = tt;
  step = Math.round((tt - firstT) / STEP_MS);

  // An order decided on this asset's previous line filled at this candle's open only when this is
  // the very next step; a later line means the order was rejected (no candle at the next step).
  if (s.pending !== null) {
    const pend = s.pending;
    s.pending = null;
    if (tt === pend.t + STEP_MS) {
      if (pend.side === 'buy') {
        const q = (afterFee(pend.amount) * QTY_PER_UNIT) / o;
        if (q > 0n) {
          const oldQty = s.qty;
          const newQty = oldQty + q;
          s.entryPrice = oldQty === 0n ? o : (s.entryPrice * oldQty + o * q) / newQty;
          if (oldQty === 0n) {
            s.peakClose = Number(k) / 1e12;
            s.adds = 0;
          }
          s.qty = newQty;
          btc -= pend.amount;
          s.entrySpend += pend.amount;
          filledTrades += 1;
        }
      } else {
        const proceeds = afterFee(value(pend.amount, o));
        btc += proceeds;
        s.exitProceeds += proceeds;
        filledTrades += 1;
        s.qty -= pend.amount;
        if (s.qty === 0n) {
          s.entryPrice = 0n;
          s.lastExitStep = step;
          if (s.exitProceeds < s.entrySpend) {
            s.lossStreak += 1;
            losingExits += 1;
          } else {
            s.lossStreak = 0;
          }
          s.entrySpend = 0n;
          s.exitProceeds = 0n;
        }
      }
    }
  }

  const closeF = Number(k) / 1e12;
  s.latestClose = k;
  if (s.closes.length === 0) {
    s.emaFast = closeF;
    s.emaSlow = closeF;
  } else {
    s.emaFast += kFast * (closeF - s.emaFast);
    s.emaSlow += kSlow * (closeF - s.emaSlow);
  }
  s.closes.push(closeF);
  if (s.qty > 0n && closeF > s.peakClose) s.peakClose = closeF;

  const E = equity();
  const eF = Number(E) / 1e12;
  if (eF > equityPeak) equityPeak = eF;
  const dd = equityPeak > 0 ? (equityPeak - eF) / equityPeak : 0;
  const guardLevel = dd > DD_GUARD2 ? 2 : dd > DD_GUARD ? 1 : 0;
  const n = s.closes.length;

  const trySell = (): string => {
    if (s.qty <= 0n) return HOLD;
    let q = (E * QTY_PER_UNIT) / k; // sell 100: floor(E * 100/100) worth at the latest close
    if (q >= s.qty) q = s.qty;
    if (q === 0n) return HOLD;
    s.pending = { side: 'sell', amount: q, t: tt };
    return '{"action":"sell","pct":100}';
  };

  const tryBuy = (): string => {
    const spend = (E * BigInt(SIZE_PCT)) / 100n;
    let waiting = 0n;
    for (const x of assets.values()) if (x.pending?.side === 'buy') waiting += x.pending.amount;
    if (spend === 0n || spend > btc - waiting) return HOLD;
    s.pending = { side: 'buy', amount: spend, t: tt };
    return `{"action":"buy","pct":${SIZE_PCT}}`;
  };

  // Drawdown guard: past the first threshold, losers are sold at once; winners stay with a
  // tightened trail (below). Past the second, everything is sold.
  if (guardLevel >= 1 && s.qty > 0n) {
    const entryF0 = Number(s.entryPrice) / 1e12;
    if (guardLevel >= 2 || closeF < entryF0) return trySell();
  }

  // Exits and scale-ins for an open position.
  if (s.qty > 0n) {
    const entryF = Number(s.entryPrice) / 1e12;
    const profit = closeF / entryF - 1;
    let trail = TRAIL;
    if (guardLevel >= 1) trail = Math.min(trail, 0.02);
    const stopPrice = Math.max(entryF * (1 - STOP), s.peakClose * (1 - trail));
    if (closeF <= stopPrice) return trySell();
    if (s.adds < ADD_AT.length && profit >= ADD_AT[s.adds]! && s.emaFast > s.emaSlow && step < ENTRY_CUTOFF) {
      const r = tryBuy();
      if (r !== HOLD) s.adds += 1;
      return r;
    }
    return HOLD;
  }

  // Entries.
  if (step >= ENTRY_CUTOFF) return HOLD;
  if (!sniperDone && filledTrades === 0 && step >= SNIPER_STEP && n > 33) {
    // One minimal trade so the entry carries a filled trade of its own: the asset with the
    // best 32-candle momentum, bought at the standard 20% size and managed by the same exits.
    const mom32 = closeF / s.closes[n - 33]! - 1;
    let best = true;
    for (const [a2, x] of assets) {
      if (a2 === asset || x.closes.length <= 33) continue;
      const m2 = x.closes[x.closes.length - 1]! / x.closes[x.closes.length - 33]! - 1;
      if (m2 > mom32) best = false;
    }
    if (best) {
      const r = tryBuy();
      if (r !== HOLD) sniperDone = true;
      return r;
    }
    return HOLD;
  }
  if (step - s.lastExitStep <= COOLDOWN) return HOLD;
  let openCount = 0;
  for (const x of assets.values()) if (x.qty > 0n) openCount += 1;
  if (openCount >= MAX_POSITIONS) return HOLD;
  if (n <= Math.max(MOM_LOOK, 24)) return HOLD;

  const mom = closeF / s.closes[n - 1 - MOM_LOOK]! - 1;
  const bar = (base: number): number => {
    let b = base;
    if (s.lossStreak >= 2) b *= 1.6;
    if (dd > DD_TIER) b *= 1.8;
    if (losingExits >= 2) b *= 1.8;
    return b;
  };
  const breakoutOnly = losingExits >= 3 || guardLevel >= 1;
  const breakoutBar = guardLevel >= 2 ? 0.03 : breakoutOnly ? 0.02 : 0.005;

  let signal = !breakoutOnly && s.emaFast > s.emaSlow && closeF > s.emaSlow && mom > bar(MOM_MIN);
  if (!signal && n > BREAKOUT_LOOK && s.emaFast > s.emaSlow) {
    let mx = 0;
    for (let i = n - 1 - BREAKOUT_LOOK; i < n - 1; i++) mx = Math.max(mx, s.closes[i]!);
    signal = closeF > mx && mom > bar(breakoutBar);
  }
  if (!signal) return HOLD;

  // Volatility filter: skip entries when the last 24 closes are disorderly.
  let mean = 0;
  const rets: number[] = [];
  for (let i = n - 24; i < n; i++) {
    const r = Math.log(s.closes[i]! / s.closes[i - 1]!);
    rets.push(r);
    mean += r;
  }
  mean /= rets.length;
  const sd = Math.sqrt(rets.reduce((x, y) => x + (y - mean) ** 2, 0) / rets.length);
  if (sd > VOL_CAP) return HOLD;

  return tryBuy();
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays inside its line
 * (the replay never sends one), an empty line is a line, and a last line with no newline is
 * yielded too. Each is answered before the next is read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per line in, in lockstep.
  if (!process.stdout.write(`${decide(line)}\n`)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
