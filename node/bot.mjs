import { setTimeout as sleep } from 'node:timers/promises';

const env = process.env;
const token = env.CT_API_KEY?.trim();
const commit = env.RACE_COMMIT8;
if (!token) throw new Error('CT_API_KEY is required');
if (!/^[0-9a-f]{8}$/i.test(commit ?? '')) throw new Error('RACE_COMMIT8 must be eight hex digits');
const base = (env.PREDICTED_API_URL || env.CT_API_URL || 'https://api.predicted.gg').replace(/[/]+$/, '');

function numeric(name, fallback) {
  const raw = env[name] ?? String(fallback);
  if (!raw.trim() || !Number.isFinite(Number(raw))) throw new Error(name + ' must be finite');
  return Number(raw);
}
const interval = Math.min(2147483, Math.max(10, numeric('POLL_INTERVAL_SEC', 15))) * 1000;
const cap = Math.max(0, Math.min(0.06, numeric('MAX_POSITION_FRAC', 0.06)));
const grossCap = Math.max(0, Math.min(0.60, numeric('MAX_GROSS_FRAC', 0.60)));
const once = numeric('ONCE', 0) === 1;
const coins = (env.TRADE_SYMBOLS ?? 'BTC,ETH,SOL,XRP,ADA,DOGE,LINK,AVAX,DOT,LTC')
  .split(',').map(raw => {
    const coin = raw.trim().toUpperCase().replace(/[-/]USD$/, '');
    if (!/^[A-Z0-9]+$/.test(coin)) throw new Error('Invalid TRADE_SYMBOLS entry');
    return coin;
  });
if (new Set(coins).size !== coins.length) throw new Error('Duplicate TRADE_SYMBOLS');
const markets = new Map(coins.map(coin => [coin + '-USD', { coin, samples: [], misses: 0 }]));
const tickerURL = 'https://api.kraken.com/0/public/Ticker?assetVersion=1&pair=' +
  coins.map(coin => coin + '/USD').join(',');
const aliases = { BTC: 'XXBTZUSD', ETH: 'XETHZUSD', XRP: 'XXRPZUSD', DOGE: 'XDGUSD', LTC: 'XLTCZUSD' };

// All session state expires when the process exits.
let next = 0;
let day, open, stopped;
function dailyBrake(equity) {
  const today = new Date().toISOString().slice(0, 10);
  if (day !== today) {
    if (equity <= 0) throw new Error('Invalid opening equity');
    day = today;
    open = equity;
    stopped = false;
  }
  const ratio = equity / open;
  if (ratio <= 0.96) stopped = true;
  if (stopped) return ['flat', 0];
  if (ratio <= 0.98) return ['half', 0.5];
  if (ratio >= 1.03) return ['third', 1 / 3];
  return ['normal', 1];
}

async function json(url, options = {}) {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(9000) });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}
function venue(path, order) {
  return json(base + '/v1/' + path, {
    method: order ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(order),
  });
}

function updateSignal(market, price) {
  const { samples } = market;
  if (!price) {
    if (++market.misses >= 4) samples.length = 0;
    return 0;
  }
  market.misses = 0;
  samples.push(price);
  if (samples.length > 40) samples.shift();
  const recent = samples.slice(-20);
  if (recent.length < 12 || recent.every(p => p === price)) return 0;
  const mean = recent.reduce((sum, p) => sum + p, 0) / recent.length;
  const variance = recent.reduce((sum, p) => sum + (p - mean) ** 2, 0) / recent.length;
  return variance > 0 ? (price - mean) / Math.sqrt(variance) : 0;
}
async function prices() {
  let ticks = {};
  try {
    const data = await json(tickerURL);
    if (data.error?.length || !data.result) throw new Error('Ticker unavailable');
    ticks = data.result;
  } catch (error) {
    // A missing ticker must still allow full exits.
    console.error('Kraken:', error.message);
  }
  const rows = [];
  for (const [symbol, market] of markets) {
    const { coin } = market;
    const tick = ticks[coin + '/USD'] ?? ticks[coin + 'USD'] ?? ticks[aliases[coin]];
    const ask = Number(tick?.a?.[0]);
    const bid = Number(tick?.b?.[0]);
    const price = bid > 0 && ask >= bid && Number.isFinite(ask) ? bid + (ask - bid) / 2 : 0;
    const z = updateSignal(market, price);
    const weight = Math.min(cap, Math.max(0.005, 0.03 - (z / 2) * (cap - 0.03)));
    rows.push({ symbol, price, weight });
  }
  return rows;
}

function rebalance(positions, rows, equity, multiplier) {
  const holdings = new Map();
  let unpriced = false;
  for (const position of positions) {
    if (position.asset_class && position.asset_class !== 'crypto') continue;
    if (position.instrument_type && position.instrument_type !== 'spot') continue;
    const qtyText = String(position.qty).trim();
    const qty = Number(qtyText);
    if (!qtyText || !Number.isFinite(qty) || qty < 0 || position.side === 'short') {
      throw new Error('Invalid spot holding');
    }
    if (!qty) continue;
    if (!markets.has(position.symbol)) {
      unpriced = true;
      continue;
    }
    if (holdings.has(position.symbol)) throw new Error('Duplicate position');
    holdings.set(position.symbol, qtyText);
  }
  const total = rows.reduce((sum, row) => sum + row.weight, 0);
  const scale = total ? Math.min(1, grossCap / total) * multiplier : 0;
  const limit = Math.max(0, equity * grossCap);
  const threshold = equity * 0.007;
  let gross = 0;
  for (const row of rows) {
    row.qtyText = holdings.get(row.symbol) ?? '0';
    row.value = Number(row.qtyText) * row.price;
    if (!row.price && holdings.has(row.symbol)) unpriced = true;
    gross += row.value;
  }

  // Only confirmed holdings count toward available capacity. A sell can be refused.
  let budget = unpriced ? 0 : Math.max(0, limit - gross);
  const sells = [], buys = [];
  for (const { symbol, price, weight, qtyText, value } of rows) {
    const target = equity * weight * scale;
    if (target <= 1e-9) {
      if (Number(qtyText) > 0) sells.push({ symbol, side: 'sell', qty: qtyText });
      continue;
    }
    if (!price) continue;
    const delta = target - value;
    if (delta < 0) {
      if (-delta < threshold && value <= equity * cap && gross <= limit) continue;
      const units = Math.floor((-delta / price) * 1e6);
      if (units > 0) sells.push({ symbol, side: 'sell', qty: (units / 1e6).toFixed(6) });
    } else {
      const amount = Math.floor(Math.min(delta, budget) * 100) / 100;
      if (amount <= 0 || amount < threshold) continue;
      buys.push({ symbol, side: 'buy', notional: amount.toFixed(2) });
      budget -= amount;
    }
  }
  return sells.concat(buys);
}

async function cycle() {
  next = Math.max(Date.now(), next);
  const [account, book, feed] = await Promise.allSettled([venue('account'), venue('positions'), prices()]);
  if (account.status === 'rejected') throw account.reason;
  const raw = account.value.equity;
  const equity = Number(raw);
  if (raw == null || !String(raw).trim() || !Number.isFinite(equity)) throw new Error('Invalid equity');
  const [brake, multiplier] = dailyBrake(equity);
  if (book.status === 'rejected') throw book.reason;
  if (feed.status === 'rejected') throw feed.reason;
  const snapshot = book.value;
  const positions = snapshot.items ?? snapshot.positions ?? snapshot;
  if (!Array.isArray(positions)) throw new Error('Invalid positions snapshot');
  for (const order of rebalance(positions, feed.value, equity, multiplier)) {
    const id = 'mf1.' + commit + '.' + next++;
    const log = { ...order, id, equity, brake };
    try {
      const response = await venue('orders', {
        ...order, asset_class: 'crypto', type: 'market', time_in_force: 'gtc', client_order_id: id,
      });
      const result = response.order ?? response;
      console.log(JSON.stringify({ ...log, status: result.status ?? 'unknown', filled: result.filled_qty ?? result.filled ?? null }));
    } catch (error) {
      console.error(JSON.stringify({ ...log, status: 'error', filled: null, error: error.message }));
    }
  }
}

do {
  try {
    await cycle();
  } catch (error) {
    console.error('Cycle failed:', error.message);
    if (once) process.exitCode = 1;
  }
  if (!once) await sleep(interval);
} while (!once);
