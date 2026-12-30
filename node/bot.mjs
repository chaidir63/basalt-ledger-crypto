import { setTimeout as sleep } from 'node:timers/promises';
import { writeFileSync, renameSync, readFileSync, existsSync } from 'node:fs';

const env = process.env;
const token = env.CT_API_KEY?.trim();
const commit = env.RACE_COMMIT8;
if (!token) throw new Error('CT_API_KEY is required');
if (!/^[0-9a-f]{8}$/i.test(commit ?? '')) throw new Error('RACE_COMMIT8 must be eight hex digits');
const base = (env.PREDICTED_API_URL || env.CT_API_URL || 'https://api.predicted.gg').replace(/[/]+$/, '');

const stateFile = env.BOT_STATE_FILE || './bot-state.json';
let state = { day: null, open: 0, stopped: false, blacklist: {}, lastOrder: {}, samples: {} };
try {
  if (existsSync(stateFile)) {
    const raw = readFileSync(stateFile, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed.day && typeof parsed.open === 'number' && typeof parsed.stopped === 'boolean' && typeof parsed.blacklist === 'object') {
      state = { lastOrder: {}, ...parsed };
    }
  }
} catch {}

function saveState() {
  const tmp = stateFile + '.tmp';
  writeFileSync(tmp, JSON.stringify(state));
  renameSync(tmp, stateFile);
}

function dailyBrake(equity) {
  const today = new Date().toISOString().slice(0, 10);
  if (state.day !== today) {
    if (equity <= 0) throw new Error('Invalid opening equity');
    state.day = today;
    state.open = equity;
    state.stopped = false;
    saveState();
  }
  const ratio = equity / state.open;
  if (ratio <= 0.96 && !state.stopped) { state.stopped = true; saveState(); }
  if (state.stopped) return ['flat', 0];
  if (ratio <= 0.98) return ['half', 0.5];
  if (ratio >= 1.03) return ['third', 1 / 3];
  return ['normal', 1];
}

function numeric(name, fallback) {
  const raw = env[name] ?? String(fallback);
  if (!raw.trim() || !Number.isFinite(Number(raw))) throw new Error(name + ' must be finite');
  return Number(raw);
}

const interval = Math.min(2147483, Math.max(60, numeric('POLL_INTERVAL_SEC', 60))) * 1000;
const cap = Math.max(0, Math.min(0.06, numeric('MAX_POSITION_FRAC', 0.06)));
const grossCap = Math.max(0, Math.min(0.60, numeric('MAX_GROSS_FRAC', 0.60)));
const once = numeric('ONCE', 0) === 1;

const defaultCoins = 'BTC,ETH,SOL,XRP,ADA,DOGE,LINK,AVAX,LTC';
const coins = (env.TRADE_SYMBOLS ?? defaultCoins).split(',').map(raw => {
  const coin = raw.trim().toUpperCase().replace(/[-/]USD$/, '');
  if (!/^[A-Z0-9]+$/.test(coin)) throw new Error('Invalid TRADE_SYMBOLS entry');
  return coin;
});
if (new Set(coins).size !== coins.length) throw new Error('Duplicate TRADE_SYMBOLS');
const aliases = { BTC: 'XXBTZUSD', ETH: 'XETHZUSD', XRP: 'XXRPZUSD', DOGE: 'XDGUSD', LTC: 'XLTCZUSD' };
const isDot = c => c === 'DOT';

const markets = new Map();
for (const coin of coins) {
  markets.set(coin + '-USD', { coin, samples: [], times: [], misses: 0, z: 0, weight: 0 });
}

function persistSamples() {
  const now = Date.now();
  const cutoff = now - 2 * 3600 * 1000;
  const out = {};
  for (const [symbol, market] of markets) {
    const s = market.samples, t = market.times;
    if (!s.length) continue;
    const pair = [];
    for (let i = 0; i < s.length; i++) {
      const ts = Number(t[i]), p = Number(s[i]);
      if (!Number.isFinite(ts) || !Number.isFinite(p) || !Number.isFinite(p - ts)) continue;
      if (ts < cutoff) continue;
      pair.push([ts, p]);
    }
    pair.length > 180 && pair.splice(0, pair.length - 180);
    if (pair.length) out[symbol] = pair;
  }
  state.samples = out;
}

function loadSamples() {
  const raw = state.samples;
  if (!raw || typeof raw !== 'object') return;
  const now = Date.now();
  const cutoff = now - 2 * 3600 * 1000;
  for (const [symbol, pairArr] of Object.entries(raw)) {
    const market = markets.get(symbol);
    if (!market || !Array.isArray(pairArr)) continue;
    const prices = [], times = [];
    for (const entry of pairArr) {
      if (!Array.isArray(entry) || entry.length < 2) continue;
      const ts = Number(entry[0]), p = Number(entry[1]);
      if (!Number.isFinite(ts) || !Number.isFinite(p) || !Number.isFinite(p - ts)) continue;
      if (ts < cutoff) continue;
      if (p <= 0) continue;
      prices.push(p);
      times.push(ts);
    }
    prices.length > 180 && prices.splice(0, prices.length - 180);
    times.length > 180 && times.splice(0, times.length - 180);
    market.samples = prices;
    market.times = times;
  }
}

loadSamples();

let cooldownUntil = 0;
let next = 0;
let blacklist = state.blacklist || {};

function isBlacklisted(symbol) {
  return blacklist[symbol] >= 3;
}

function record422(symbol) {
  blacklist[symbol] = (blacklist[symbol] || 0) + 1;
  state.blacklist = blacklist;
  if (blacklist[symbol] === 3) {
    console.log(JSON.stringify({ event: 'blacklist', symbol, count: 3 }));
  }
  saveState();
}

async function json(url, options = {}) {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(9000) });
  if (response.status === 429) {
    cooldownUntil = Date.now() + 120000;
    throw new Error('HTTP 429');
  }
  if (!response.ok) {
    throw new Error('HTTP ' + response.status);
  }
  return response.json();
}

function venue(path, order, symbol) {
  return json(base + '/v1/' + path, {
    method: order ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: order ? JSON.stringify(order) : undefined,
  }).catch(err => {
    if (err.message.startsWith('HTTP 422') && symbol) {
      record422(symbol);
    }
    throw err;
  });
}

function updateSignal(market, price) {
  const { samples, times } = market;
  if (!price) {
    if (++market.misses >= 4) { samples.length = 0; times.length = 0; }
    return 0;
  }
  market.misses = 0;
  samples.push(price);
  times.push(Date.now());
  if (samples.length > 180) { samples.shift(); times.shift(); }

  if (isDot(market.coin)) {
    market.z = 0;
    market.weight = 0;
    return 0;
  }

  const recent = samples.slice(-60);
  if (recent.length < 20) {
    market.z = 0;
    market.weight = 0;
    return 0;
  }
  const mean = recent.reduce((s, p) => s + p, 0) / recent.length;
  const variance = recent.reduce((s, p) => s + (p - mean) ** 2, 0) / recent.length;
  const std = Math.sqrt(variance);
  market.z = std > 0 ? (price - mean) / std : 0;
  market.weight = Math.min(cap, Math.max(0, 0.02 - 0.015 * market.z));
  return market.z;
}

async function prices() {
  let ticks = {};
  try {
    const tickerURL = 'https://api.kraken.com/0/public/Ticker?assetVersion=1&pair=' +
      coins.map(c => c + '/USD').join(',');
    const data = await json(tickerURL);
    if (data.error?.length || !data.result) throw new Error('Ticker unavailable');
    ticks = data.result;
  } catch (error) {
    console.error('Kraken:', error.message);
  }
  const rows = [];
  let btcMean = 0;
  let btcSamples = [];
  for (const [symbol, market] of markets) {
    const { coin } = market;
    const tick = ticks[coin + '/USD'] ?? ticks[coin + 'USD'] ?? ticks[aliases[coin]];
    const ask = Number(tick?.a?.[0]);
    const bid = Number(tick?.b?.[0]);
    const price = bid > 0 && ask >= bid && Number.isFinite(ask) ? bid + (ask - bid) / 2 : 0;
    updateSignal(market, price);
    if (coin === 'BTC') {
      btcSamples = market.samples.slice(-60);
      btcMean = btcSamples.length >= 20 ? btcSamples.reduce((s, p) => s + p, 0) / btcSamples.length : 0;
    }
    rows.push({ symbol, price, weight: market.weight, z: market.z });
  }

  let trend = 0;
  const btcPrice = rows.find(r => r.symbol === 'BTC-USD')?.price ?? 0;
  if (btcMean > 0 && btcSamples.length >= 20 && btcPrice > 0) {
    trend = btcPrice / btcMean - 1;
  }

  let regimeCap = grossCap;
  if (trend < -0.005) regimeCap = 0.20;
  else if (trend < 0) regimeCap = 0.35;

  const allZPositive = rows.every(r => r.z > 1);
  if (allZPositive) regimeCap = Math.min(regimeCap, 0.10);

  const totalWeight = rows.reduce((s, r) => s + r.weight, 0);
  const scale = totalWeight > 0 ? Math.min(1, regimeCap / totalWeight) : 0;

  for (const row of rows) {
    row.weight *= scale;
    row.trend = trend;
    row.regimeCap = regimeCap;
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

  const threshold = equity * 0.015;
  const regimeCap = rows[0]?.regimeCap ?? grossCap;
  const limit = Math.max(0, equity * regimeCap * multiplier);
  let gross = 0;
  for (const row of rows) {
    gross += Number(holdings.get(row.symbol) ?? '0') * row.price;
    if (!row.price && holdings.has(row.symbol)) unpriced = true;
  }
  let budget = unpriced ? 0 : Math.max(0, limit - gross);
  const sells = [], buys = [];
  for (const row of rows) {
    const qtyText = holdings.get(row.symbol) ?? '0';
    const value = Number(qtyText) * row.price;
    if (!row.price && holdings.has(row.symbol)) unpriced = true;

    const target = equity * row.weight * multiplier;
    if (target <= 1e-9) {
      if (Number(qtyText) > 0) sells.push({ symbol: row.symbol, side: 'sell', qty: qtyText, delta: value });
      continue;
    }
    if (!row.price) continue;
    const delta = target - value;
    if (delta < 0) {
      if (-delta < threshold && value <= equity * cap && gross <= Math.max(limit, equity * grossCap)) continue;
      const units = Math.floor((-delta / row.price) * 1e6);
      if (units > 0) sells.push({ symbol: row.symbol, side: 'sell', qty: (units / 1e6).toFixed(6), delta: -delta });
    } else {
      const amount = Math.floor(Math.min(delta, budget, equity * cap - value) * 100) / 100;
      if (amount <= 0 || amount < threshold) continue;
      buys.push({ symbol: row.symbol, side: 'buy', notional: amount.toFixed(2), delta: amount });
      budget -= amount;
    }
  }

  sells.sort((a, b) => b.delta - a.delta);
  buys.sort((a, b) => b.delta - a.delta);

  const orders = [];
  for (const s of sells) {
    if (orders.length >= 6) break;
    orders.push(s);
  }
  for (const b of buys) {
    if (orders.length >= 6) break;
    orders.push(b);
  }

  return orders;
}

async function cycle() {
  if (Date.now() < cooldownUntil) return;

  const [account, book, feed] = await Promise.allSettled([venue('account'), venue('positions'), prices()]);

  persistSamples();
  saveState();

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

  const orders = rebalance(positions, feed.value, equity, multiplier);

  next = Math.max(Date.now(), next);
  for (const { delta, ...order } of orders) {
    if (isBlacklisted(order.symbol)) continue;
    if (multiplier > 0 && Date.now() - (state.lastOrder[order.symbol] ?? 0) < 1800000) continue;
    state.lastOrder[order.symbol] = Date.now();
    saveState();
    const id = 'mf1.' + commit + '.' + next++;
    const logObj = { ...order, id, equity, brake, trend: feed.value[0]?.trend ?? 0, regimeCap: feed.value[0]?.regimeCap ?? grossCap };
    try {
      const response = await venue('orders', {
        ...order, asset_class: 'crypto', type: 'market', time_in_force: 'gtc', client_order_id: id,
      }, order.symbol);
      const result = response.order ?? response;
      console.log(JSON.stringify({ ...logObj, status: result.status ?? 'unknown', filled: result.filled_qty ?? result.filled ?? null }));
    } catch (error) {
      if (error.message === 'HTTP 429') break;
      console.error(JSON.stringify({ ...logObj, status: 'error', filled: null, error: error.message }));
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
