// Washout Capitulation Slots — hourly SOL/USDC paper-trading bot (make.fun solana-bars-1h).
//
// Short-window (72h forward) washout dip-buying cluster, cash when cold:
//   Entry: close is down from its trailing 12h high by >= 2.8% (SOL/WETH/JITOSOL),
//     >= 4.0% (RAY) or >= 4.8% (FARTCOIN/POPCAT/WIF), and the washout is fresh:
//     3h return <= -2.0% or 6h return <= -5.2%. Deepest dips first.
//   Size: 4 full-size slots at 24.5% of equity each (under the 25% weight cap);
//     no proportional laddering, no momentum rotation.
//   Bounce exit: +3.5% over cost; trailing giveback once +2.0% was seen and the
//     gain falls to +0.8%; hard stop -6.0%; 18h time stop. 6h cooldown per symbol.
//   Trade-count guardrail (min 8 trades): deployment checkpoints at bars 28/44/58
//     top buys up to 3/5/7, deepest available dip first, so a flat or rising window
//     still trades instead of sitting in cash below the guardrail.
//   At most 10 buys per window, keeping total trades in the 8-23 band.
// Deterministic, long only, paper only, no network, no keys.

import { BPS, runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const SLOTS = 4;
const SLOT_BPS = 2450n; // 24.5% of equity per full-size slot
const LOOKBACK = 12;
const DIP_THRESHOLD: Record<string, number> = {
  SOL: 0.028, WETH: 0.028, JITOSOL: 0.028, RAY: 0.04,
  FARTCOIN: 0.048, POPCAT: 0.048, WIF: 0.048,
};
const DEFAULT_DIP = 0.04;
const FRESH_3H = -0.02;
const FRESH_6H = -0.052;
const TAKE_PROFIT = 0.035;
const TRAIL_ARM = 0.02;
const TRAIL_GIVEBACK = 0.008;
const STOP_LOSS = -0.06;
const HOLD_BARS = 18;
const COOLDOWN_BARS = 6;
const MAX_BUYS = 10;
const MAX_SLIPPAGE_BPS = 500;
const CHECKPOINTS: [number, number][] = [[28, 3], [44, 5], [58, 7]];

const history = new Map<string, number[]>();
const entrySeq = new Map<string, number>();
const peakReturn = new Map<string, number>();
const cooldownUntil = new Map<string, number>();
const pendingBuys = new Map<string, number>();
let buysSent = 0;
let firstTradableSeq = -1;

function dipOf(symbol: string): { dip: number; r3: number; r6: number } | null {
  const h = history.get(symbol);
  if (!h || h.length < LOOKBACK + 1) return null;
  const now = h[h.length - 1];
  let hi = 0;
  for (let i = h.length - LOOKBACK - 1; i < h.length - 1; i++) if (h[i] > hi) hi = h[i];
  if (!(hi > 0) || !(now > 0)) return null;
  return { dip: 1 - now / hi, r3: now / h[h.length - 4] - 1, r6: now / h[h.length - 7] - 1 };
}

await runBars({
  onBatch(state: BarsState, batch) {
    const seq = batch.seq;
    for (const { symbol } of state.hello.symbols) {
      const closes = history.get(symbol) ?? [];
      const close = state.close(symbol);
      closes.push(close === null ? (closes[closes.length - 1] ?? 0) : Number(close));
      history.set(symbol, closes);
    }
    if (state.warmingUp) return [];
    if (firstTradableSeq < 0) firstTradableSeq = seq;

    // Reconcile pending buys: an order that never became a position did not fill.
    for (const [symbol, sentSeq] of [...pendingBuys]) {
      if (state.positions.has(symbol)) {
        if (!entrySeq.has(symbol)) entrySeq.set(symbol, seq);
        pendingBuys.delete(symbol);
      } else if (seq > sentSeq) {
        buysSent--;
        pendingBuys.delete(symbol);
      }
    }
    for (const symbol of state.positions.keys()) {
      if (!entrySeq.has(symbol)) entrySeq.set(symbol, seq);
    }

    const orders: OrderInput[] = [];
    const selling = new Set<string>();

    // Bounce / giveback / stop / time exits.
    for (const [symbol, position] of state.positions) {
      const value = state.value(symbol, position.qty);
      if (position.cost === 0n) continue;
      const ret = Number(value) / Number(position.cost) - 1;
      const peak = Math.max(peakReturn.get(symbol) ?? ret, ret);
      peakReturn.set(symbol, peak);
      const held = seq - (entrySeq.get(symbol) ?? seq);
      if (
        ret >= TAKE_PROFIT ||
        (peak >= TRAIL_ARM && ret <= TRAIL_GIVEBACK) ||
        ret <= STOP_LOSS ||
        held >= HOLD_BARS
      ) {
        orders.push({ side: 'sell', symbol, qty: position.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        selling.add(symbol);
        entrySeq.delete(symbol);
        peakReturn.delete(symbol);
        cooldownUntil.set(symbol, seq + COOLDOWN_BARS);
      }
    }

    const openAfterSells = state.positions.size - selling.size;
    let freeSlots = Math.min(SLOTS, state.hello.caps.max_open_positions) - openAfterSells;
    const rel = seq - firstTradableSeq;

    const candidates: { symbol: string; dip: number; washout: boolean }[] = [];
    for (const { symbol } of state.hello.symbols) {
      if (state.positions.has(symbol) || pendingBuys.has(symbol)) continue;
      if (state.close(symbol) === null) continue;
      const d = dipOf(symbol);
      if (!d) continue;
      const threshold = DIP_THRESHOLD[symbol] ?? DEFAULT_DIP;
      const washout = d.dip >= threshold && (d.r3 <= FRESH_3H || d.r6 <= FRESH_6H);
      candidates.push({ symbol, dip: d.dip, washout });
    }
    candidates.sort((a, b) => b.dip - a.dip);

    let want = candidates.filter(
      (c) => c.washout && seq >= (cooldownUntil.get(c.symbol) ?? -1),
    );
    // Deployment checkpoints: guarantee the minimum-trade guardrail.
    let checkpointTarget = 0;
    for (const [bar, target] of CHECKPOINTS) if (rel >= bar) checkpointTarget = target;
    if (buysSent < checkpointTarget) {
      const needed = checkpointTarget - buysSent;
      // Before the last checkpoint, only top up into an actual dip, never a fresh high.
      const extra = candidates.filter(
        (c) => !want.includes(c) && (rel >= CHECKPOINTS[CHECKPOINTS.length - 1][0] || c.dip > 0),
      );
      want = [...want, ...extra.slice(0, Math.max(0, needed - want.length))];
    }

    const maxOrders = state.hello.caps.max_orders_per_bar;
    const buyCount = Math.max(
      0,
      Math.min(want.length, freeSlots, MAX_BUYS - buysSent, maxOrders - orders.length),
    );
    if (buyCount > 0 && state.cash > 0n) {
      const capBps = BigInt(Math.min(Number(SLOT_BPS), state.hello.caps.max_weight_bps - 50));
      const fullSlot = (capBps * state.equity) / BPS;
      const cashShare = (state.cash * 99n) / (100n * BigInt(buyCount));
      const slice = fullSlot < cashShare ? fullSlot : cashShare;
      if (slice >= BigInt(state.hello.fees.min_notional_quote_units)) {
        for (const candidate of want.slice(0, buyCount)) {
          orders.push({
            side: 'buy',
            symbol: candidate.symbol,
            notional_quote_units: slice,
            max_slippage_bps: MAX_SLIPPAGE_BPS,
          });
          pendingBuys.set(candidate.symbol, seq);
          buysSent++;
          freeSlots--;
        }
      }
    }
    return orders;
  },
});
