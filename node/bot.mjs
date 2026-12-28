// BASALT LEDGER — live spot mean-reversion bot for predicted-crypto-week-02.
// Node 22+, stdlib only. Runs on the entrant's machine against https://api.predicted.gg;
// prices from Kraken's public ticker (one call, all coins). Every race order is tagged
// client_order_id "mf1.<commit8>.<n>".
//
// Strategy (MPPM gamma=10: variance is taxed hard, so stay small and diversified):
//   - 10 spot coins, long-or-flat only (no leverage, no liquidation path).
//   - Per-coin cap 6% of equity; gross exposure hard-capped at 0.60x equity.
//   - Baseline target 3% per coin (0.30x gross). Mean-reversion tilt: each coin's
//     deviation from its own rolling mean (z-score over the last ~5 min of 15s polls)
//     scales the target between 0.5% (stretched up, trim) and 6% (washed out, add).
//   - Daily brakes: if equity is down >=2% from the day's first reading, halve all
//     targets; down >=4%, go flat for the rest of the UTC day. If up >=3% on the
//     day, bank it: targets cut to a third (lock the split, MPPM loves a quiet win).
//   - Rebalance on deltas >=0.7% except cap trims and forced exits, poll every 15s
//     so a VM replacement re-warms in ~3 minutes and the basket is re-established
//     from live positions (state is read from predicted.gg, never assumed).
//
// Env: CT_API_KEY (required, never commit), RACE_COMMIT8 (required),
//      PREDICTED_API_URL/CT_API_URL, TRADE_SYMBOLS, POLL_INTERVAL_SEC (default 15),
//      MAX_POSITION_FRAC (default 0.06), MAX_GROSS_FRAC (default 0.60), ONCE=1.

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const COMMIT8_RE = /^[0-9a-f]{8}$/i;
const ASSET_CLASS = 'crypto';
const TIME_IN_FORCE = 'gtc';
const QTY_DECIMALS = 6;
const HISTORY_MAX = 40;
const WARMUP = 12;
const BASE_FRAC = 0.03;
const MIN_FRAC = 0.005;
const REBALANCE_FRAC = 0.007;

function requiredEnv(names) {
  for (const name of names) {
    const val = process.env[name]?.trim();
    if (val) return val;
  }
  throw new Error(`Missing required environment variable: ${names.join(' or ')}`);
}

async function apiJson(baseUrl, apiKey, path, init = {}) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}${path}`, {
    ...init,
    signal: AbortSignal.timeout(30_000),
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
      ...(init.headers ?? {}),
    },
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${body.slice(0, 300)}`);
  return JSON.parse(body);
}

/** Kraken public mid prices for every spot coin, one call, no key. */
async function fetchKrakenPrices(symbols) {
  const coins = symbols.filter((s) => /^[A-Z0-9]+-USD$/.test(s));
  const prices = new Map();
  if (coins.length === 0) return prices;
  const query = coins.map((s) => s.replace('-', '/')).join(',');
  const res = await fetch(`https://api.kraken.com/0/public/Ticker?assetVersion=1&pair=${query}`, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Kraken HTTP ${res.status}`);
  const doc = await res.json();
  if (!doc.result) throw new Error(`Kraken: ${(doc.error ?? []).join(', ') || 'no result'}`);
  for (const symbol of coins) {
    const ticker = doc.result[symbol.replace('-', '/')];
    const ask = Number(ticker?.a?.[0]);
    const bid = Number(ticker?.b?.[0]);
    if (ask > 0 && bid > 0) prices.set(symbol, (ask + bid) / 2);
  }
  return prices;
}

/** Mean-reversion target fraction for one coin from its price history. */
function targetFrac(prices, maxPosFrac) {
  if (prices.length < WARMUP) return BASE_FRAC;
  const window = prices.slice(-20);
  const mean = window.reduce((a, b) => a + b, 0) / window.length;
  const variance = window.reduce((a, b) => a + (b - mean) ** 2, 0) / window.length;
  const sd = Math.sqrt(variance);
  const last = prices[prices.length - 1];
  if (!(sd > 0) || !(mean > 0)) return BASE_FRAC;
  const z = (last - mean) / sd;
  const frac = BASE_FRAC - (z / 2) * (maxPosFrac - BASE_FRAC);
  return Math.min(maxPosFrac, Math.max(MIN_FRAC, frac));
}

/** Daily brake multiplier from the UTC day's first equity reading. */
function brakeMultiplier(state, equity) {
  const day = new Date().toISOString().slice(0, 10);
  if (state.dayKey !== day) {
    state.dayKey = day;
    state.dayStartEquity = equity;
    state.flatForDay = false;
  }
  const dayReturn = equity / state.dayStartEquity - 1;
  if (dayReturn <= -0.04) state.flatForDay = true;
  if (state.flatForDay) return 0;
  if (dayReturn <= -0.02) return 0.5;
  if (dayReturn >= 0.03) return 1 / 3;
  return 1;
}

function floorQty(qty) {
  const scale = 10 ** QTY_DECIMALS;
  return (Math.floor(qty * scale + 1e-9) / scale).toFixed(QTY_DECIMALS);
}

async function step(state) {
  const [account, posList] = await Promise.all([
    apiJson(state.baseUrl, state.apiKey, '/v1/account'),
    apiJson(state.baseUrl, state.apiKey, '/v1/positions'),
  ]);
  const equity = Number(account.equity ?? 0);
  if (!Number.isFinite(equity) || equity <= 0) throw new Error('Account equity unavailable or non-positive');
  const positions = new Map(
    (posList.items ?? []).map((p) => [String(p.symbol), { qty: Number(p.qty ?? 0), qtyText: String(p.qty ?? '0') }]),
  );

  const brake = brakeMultiplier(state, equity);
  const prices = brake === 0 ? null : await fetchKrakenPrices(state.symbols);
  const plans = [];
  let grossTarget = 0;
  for (const symbol of state.symbols) {
    if (brake === 0) {
      if (positions.get(symbol)?.qty > 0) plans.push({ symbol, target: 0 });
      continue;
    }
    const price = prices.get(symbol);
    if (!price) continue;
    const last = state.history.get(symbol);
    const hist = last && Date.now() - last.at <= 4 * state.pollSec * 1000 ? last.prices : [];
    hist.push(price);
    if (hist.length > HISTORY_MAX) hist.shift();
    state.history.set(symbol, { at: Date.now(), prices: hist });
    const frac = Math.min(state.maxPosFrac, targetFrac(hist, state.maxPosFrac) * brake);
    plans.push({ symbol, price, target: equity * frac });
    grossTarget += equity * frac;
  }
  const grossCap = equity * state.maxGrossFrac;
  const scale = grossTarget > grossCap ? grossCap / grossTarget : 1;

  if (brake !== 0) plans.sort((a, b) => {
    const da = a.target * scale - (positions.get(a.symbol)?.qty ?? 0) * a.price;
    const db = b.target * scale - (positions.get(b.symbol)?.qty ?? 0) * b.price;
    return da - db;
  });

  for (const plan of plans) {
    const pos = positions.get(plan.symbol) ?? { qty: 0, qtyText: '0' };
    const currentValue = brake === 0 ? 0 : pos.qty * plan.price;
    const delta = plan.target * scale - currentValue;
    if (brake !== 0 && currentValue <= equity * state.maxPosFrac &&
        Math.abs(delta) < equity * REBALANCE_FRAC) continue;
    state.seq += 1;
    const clientOrderId = `mf1.${state.commit8}.${state.seq}`;
    let orderRequest;
    if (delta > 0) {
      orderRequest = {
        client_order_id: clientOrderId, symbol: plan.symbol, asset_class: ASSET_CLASS,
        side: 'buy', type: 'market', notional: (Math.floor(delta * 100) / 100).toFixed(2), time_in_force: TIME_IN_FORCE,
      };
    } else {
      const sellQty = plan.target * scale <= equity * 0.001
        ? pos.qtyText
        : floorQty(Math.min(pos.qty, Math.abs(delta) / plan.price));
      if (!(Number(sellQty) > 0)) continue;
      orderRequest = {
        client_order_id: clientOrderId, symbol: plan.symbol, asset_class: ASSET_CLASS,
        side: 'sell', type: 'market', qty: sellQty, time_in_force: TIME_IN_FORCE,
      };
    }
    try {
      const accepted = await apiJson(state.baseUrl, state.apiKey, '/v1/orders', {
        method: 'POST', body: JSON.stringify(orderRequest),
      });
      const status = accepted.order?.status ?? 'accepted';
      const filled = accepted.order?.filled_qty ?? '?';
      console.log(`[${new Date().toISOString()}] ${orderRequest.side} ${orderRequest.notional ? '$' + orderRequest.notional : orderRequest.qty} ${plan.symbol} id=${clientOrderId} status=${status} filled=${filled} equity=${equity.toFixed(2)} brake=${brake.toFixed(2)}`);
    } catch (err) {
      console.error(`[${new Date().toISOString()}] ${plan.symbol} order refused: ${err.message}`);
    }
  }
}

async function main() {
  const baseUrl = process.env.PREDICTED_API_URL?.trim() || process.env.CT_API_URL?.trim() || 'https://api.predicted.gg';
  const apiKey = requiredEnv(['CT_API_KEY']);
  const commit8 = requiredEnv(['RACE_COMMIT8']).toLowerCase();
  if (!COMMIT8_RE.test(commit8)) throw new Error('RACE_COMMIT8 must be exactly 8 hex characters');
  const symbols = (process.env.TRADE_SYMBOLS ??
    'BTC-USD,ETH-USD,SOL-USD,XRP-USD,ADA-USD,DOGE-USD,LINK-USD,AVAX-USD,DOT-USD,LTC-USD')
    .split(',').map((s) => s.trim()).filter(Boolean);
  if (new Set(symbols).size !== symbols.length) throw new Error('Duplicate trade symbol');
  const pollSec = Math.max(10, Number(process.env.POLL_INTERVAL_SEC) || 15);
  const maxPosFrac = Math.min(0.06, Math.max(0.01, Number(process.env.MAX_POSITION_FRAC ?? '0.06')));
  const maxGrossFrac = Math.min(0.6, Math.max(0.05, Number(process.env.MAX_GROSS_FRAC ?? '0.60')));
  if (![pollSec, maxPosFrac, maxGrossFrac].every(Number.isFinite)) throw new Error('Invalid numeric setting');
  const state = {
    baseUrl, apiKey, commit8, symbols, pollSec, maxPosFrac, maxGrossFrac,
    seq: Date.now(),
    history: new Map(), dayKey: null, dayStartEquity: 0, flatForDay: false,
  };
  console.log(`BASALT LEDGER starting: symbols=${symbols.join(',')} commit8=${commit8} cap=${maxPosFrac} gross<=${maxGrossFrac} poll=${pollSec}s`);
  while (true) {
    const started = Date.now();
    try { await step(state); } catch (err) { console.error(`[${new Date().toISOString()}] cycle error: ${err.message}`); }
    if (process.env.ONCE === '1') break;
    await new Promise((r) => setTimeout(r, Math.max(0, pollSec * 1000 - (Date.now() - started))));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => { console.error(err.message); process.exit(1); });
}
