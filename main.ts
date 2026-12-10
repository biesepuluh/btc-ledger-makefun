// BTC Ledger bot v6: drawdown-first trend trading on BTC-quoted 15-minute candles.
//
// Wire protocol (agent-fun/btc-ledger/v1): the replay sends one JSON candle per line on
// stdin and expects exactly one JSON decision per line on stdout, in lockstep. Prices are
// pBTC (10^-12 BTC) per whole unit. Buying or selling N moves N% of total holdings, fills
// at the asset's next open minus a 0.3% fee, and anything still open at the end is sold at
// its last close with the same fee. The score is the final BTC balance multiplied by one
// minus the worst drawdown of the equity curve, so every rule below serves two goals at
// once: ride trends that are actually confirmed, and never let the equity curve dip far.
//
// How a decision is made (STRATEGY.md has the full rule set):
//   - The bot rebuilds the ledger from the candle stream alone — BTC balance, positions,
//     orders waiting to fill — using exact integer pBTC arithmetic, so its stops and sizes
//     always refer to the real account. An order whose fill step goes by with no candle
//     for its asset was rejected by the replay, and the mirror drops such stale orders.
//   - Entries need EMA12 above EMA32, the close above EMA32, 12-candle momentum over
//     +1.7%, and 24-candle return volatility under 0.8%; a close above the previous 24
//     closes' high with the EMA trend up and momentum over +0.8% also qualifies. Entries
//     start once 17 closes exist. Size is per asset (ETH 35%, SOL 30%, RAY 25%, anything
//     else 30% of holdings), held to 20% before step 48 while the window is young and
//     also held to 20% whenever equity drawdown is past 0.8%. A position that is up 2%
//     scales in once with a further 25%, but only while equity sits within 0.5% of its
//     peak, so risk is never added while the account is already underwater. After a
//     winning exit the asset's entry bar drops to 70% for 32 steps.
//   - Exits: a 1.5% hard stop under the average entry fill, or a 5% trailing stop under
//     the best close since entry, whichever sits higher. No averaging down.
//   - Drawdown guard: past 1.2% equity drawdown the momentum bar for entries rises by
//     80%, so caution starts before the hard guard; past 1.8%, losing positions are sold,
//     winners' trailing stops tighten to 2%, and only strong breakouts may enter; past
//     3.3%, everything is sold. The guard eases off again as equity recovers. Losing exits
//     also raise the entry bar, and after three of them only strong breakouts may enter.
//   - If nothing has filled by step 216 of 288, the bot takes one 20% trade in the asset
//     with the best 32-candle momentum and keeps retrying on later steps until a fill
//     lands, so the entry always contains a filled trade of its own even if candles go
//     missing.
//
// The bot is deterministic: no randomness, no clock, no network, no file reads. One file,
// no imports, erasable TypeScript that Node 22 runs as-is. Input lines are split on "\n"
// alone and every line gets an answer; a line that cannot be read gets a hold.

const STEP_MS = 15 * 60_000;
const QTY_PER_UNIT = 10n ** 12n;
const START_PBTC = 10n ** 12n;
const ENTRY_CUTOFF = 276; // of 288 steps: no new entries in the last 12 steps
const SNIPER_STEP = 216;
const SNIPER_SIZE = 20;
const MAX_POSITIONS = 3;
const COOLDOWN = 4;
const EMA_FAST = 12;
const EMA_SLOW = 32;
const MOM_LOOK = 12;
const MOM_MIN = 0.017;
const BREAKOUT_LOOK = 24;
const VOL_CAP = 0.008;
const VOL_LOOK = 24;
const WARMUP = 17; // closes needed before entries (volatility uses the returns available)
const STOP = 0.015;
const TRAIL = 0.05;
const ADD_AT = [0.02]; // scale in once at +2% profit
const ADD_SIZE = 25; // scale-in size, % of holdings
const ADD_MAX_DD = 0.005; // scale-ins only while equity is within 0.5% of its peak
const DD_TIER = 0.012; // past this drawdown the entry bar rises
const DD_SIZE_CAP_AT = 0.008; // past this drawdown entry size is capped at DD_SIZE_CAP
const DD_SIZE_CAP = 20;
const DD_GUARD = 0.018; // past this: sell losers, breakout-only entries
const DD_GUARD2 = 0.033; // past this: sell everything
const EARLY_CAP_UNTIL = 48; // entries before this step are capped at EARLY_CAP_SIZE
const EARLY_CAP_SIZE = 20;
const REENTRY_CUT = 0.7; // entry-bar multiplier after a winning exit
const REENTRY_WINDOW = 32; // steps the cut lasts

const sizeOf = (asset: string): number => (asset === 'ETH' ? 35 : asset === 'SOL' ? 30 : asset === 'RAY' ? 25 : 30);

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
  lastExitWin: boolean;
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
const kFast = 2 / (EMA_FAST + 1);
const kSlow = 2 / (EMA_SLOW + 1);

function stateOf(asset: string): AssetState {
  let s = assets.get(asset);
  if (s === undefined) {
    s = {
      closes: [], emaFast: 0, emaSlow: 0, qty: 0n, entryPrice: 0n, peakClose: 0,
      adds: 0, pending: null, lastExitStep: -1000, lastExitWin: false, latestClose: 0n,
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

  // An order whose fill step has passed with no line for its asset was rejected by the replay
  // (no candle at the next step); clear it so the mirror's sizing tracks the real account.
  for (const x of assets.values()) {
    if (x !== s && x.pending !== null && x.pending.t + STEP_MS < tt) x.pending = null;
  }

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
          s.lastExitWin = s.exitProceeds >= s.entrySpend;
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

  const tryBuy = (pct: number): string => {
    const spend = (E * BigInt(pct)) / 100n;
    let waiting = 0n;
    for (const x of assets.values()) if (x.pending?.side === 'buy') waiting += x.pending.amount;
    if (spend === 0n || spend > btc - waiting) return HOLD;
    s.pending = { side: 'buy', amount: spend, t: tt };
    return `{"action":"buy","pct":${pct}}`;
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
    if (s.adds < ADD_AT.length && profit >= ADD_AT[s.adds]! && s.emaFast > s.emaSlow && step < ENTRY_CUTOFF && dd < ADD_MAX_DD) {
      const r = tryBuy(ADD_SIZE);
      if (r !== HOLD) s.adds += 1;
      return r;
    }
    return HOLD;
  }

  // Entries.
  if (step >= ENTRY_CUTOFF) return HOLD;
  if (filledTrades === 0 && step >= SNIPER_STEP && n > 33) {
    // One minimal trade so the entry carries a filled trade of its own: the asset with the
    // best 32-candle momentum, bought at 20% and managed by the same exits. The attempt
    // repeats on later steps until a fill lands (a missing next candle rejects the order),
    // but never while another buy is already waiting to fill.
    let anyPendingBuy = false;
    for (const x of assets.values()) if (x.pending?.side === 'buy') anyPendingBuy = true;
    if (anyPendingBuy) return HOLD;
    const mom32 = closeF / s.closes[n - 33]! - 1;
    let best = true;
    for (const [a2, x] of assets) {
      if (a2 === asset || x.closes.length <= 33) continue;
      const m2 = x.closes[x.closes.length - 1]! / x.closes[x.closes.length - 33]! - 1;
      if (m2 > mom32) best = false;
    }
    if (best) return tryBuy(SNIPER_SIZE);
    return HOLD;
  }
  if (step - s.lastExitStep <= COOLDOWN) return HOLD;
  let openCount = 0;
  for (const x of assets.values()) if (x.qty > 0n) openCount += 1;
  if (openCount >= MAX_POSITIONS) return HOLD;
  if (n < WARMUP) return HOLD;

  const mom = closeF / s.closes[n - 1 - MOM_LOOK]! - 1;
  const bar = (base: number): number => {
    let mult = 1;
    if (s.lossStreak >= 2) mult *= 1.6;
    if (dd > DD_TIER) mult *= 1.8;
    if (losingExits >= 2) mult *= 1.8;
    let b = base * mult;
    if (s.lastExitWin && step - s.lastExitStep <= REENTRY_WINDOW) b *= REENTRY_CUT;
    return b;
  };
  const breakoutOnly = losingExits >= 3 || guardLevel >= 1;
  const breakoutBar = guardLevel >= 2 ? 0.03 : breakoutOnly ? 0.02 : 0.008;

  let signal = !breakoutOnly && s.emaFast > s.emaSlow && closeF > s.emaSlow && mom > bar(MOM_MIN);
  if (!signal && n > BREAKOUT_LOOK && s.emaFast > s.emaSlow) {
    let mx = 0;
    for (let i = n - 1 - BREAKOUT_LOOK; i < n - 1; i++) mx = Math.max(mx, s.closes[i]!);
    signal = closeF > mx && mom > bar(breakoutBar);
  }
  if (!signal) return HOLD;

  // Volatility filter: skip entries when the recent closes are disorderly. Early in the
  // window fewer than 24 returns exist; the filter then uses the returns available.
  const look = Math.min(VOL_LOOK, n - 1);
  if (look >= 4) {
    let mean = 0;
    const rets: number[] = [];
    for (let i = n - look; i < n; i++) {
      const r = Math.log(s.closes[i]! / s.closes[i - 1]!);
      rets.push(r);
      mean += r;
    }
    mean /= rets.length;
    const sd = Math.sqrt(rets.reduce((x, y) => x + (y - mean) ** 2, 0) / rets.length);
    if (sd > VOL_CAP) return HOLD;
  }

  let entrySize = step < EARLY_CAP_UNTIL ? Math.min(sizeOf(asset), EARLY_CAP_SIZE) : sizeOf(asset);
  // Tiered guard sizing: once equity is more than 0.8% under its peak, new entries shrink to
  // 20% of holdings, so recovery trades risk less before the hard guard thresholds bite.
  if (dd > DD_SIZE_CAP_AT) entrySize = Math.min(entrySize, DD_SIZE_CAP);
  return tryBuy(entrySize);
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
