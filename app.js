"use strict";
/* PumpScope — SW-1002. GeckoTerminal public API, no keys.
   New Solana pools -> keep dex pump-fun (bonding curve) + pumpswap (migrated).
   Polls every 15s (well inside the public rate limit), dedupes by pool. */
const GT = "https://api.geckoterminal.com/api/v2";
const GRADUATION_MCAP = 69000; // approx. pump.fun graduation threshold, USD
const POLL_MS = 15000;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = (v) => { const n = parseFloat(v); return isFinite(n) ? n : null; };
const money = (n) => n == null ? "—" : n >= 1e6 ? "$" + (n / 1e6).toFixed(2) + "M"
  : n >= 1e3 ? "$" + (n / 1e3).toFixed(1) + "K" : "$" + n.toFixed(0);
const age = (iso) => {
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  return !isFinite(m) || m < 0 ? "—" : m < 60 ? Math.max(m, 1) + "m" : m < 1440 ? Math.floor(m / 60) + "h" : Math.floor(m / 1440) + "d";
};

let pools = new Map();        // poolAddress -> token record (latest snapshot wins)
let seenAt = new Map();       // poolAddress -> first-seen ms (for "new" alerts)
let selected = null;          // poolAddress whose trades are shown
let paused = false;
let watch = new Set(JSON.parse(localStorage.getItem("pumpscope-watch") || "[]"));
let alerted = new Set();      // pool+bucket keys already toasted

function parsePools(json) {
  const tokens = {};
  for (const inc of json.included || []) {
    if (inc.type === "token") tokens[inc.id] = inc.attributes;
  }
  const out = [];
  for (const d of json.data || []) {
    const dex = d.relationships?.dex?.data?.id;
    if (dex !== "pump-fun" && dex !== "pumpswap") continue;
    const a = d.attributes;
    const baseId = d.relationships?.base_token?.data?.id || "";
    const tok = tokens[baseId] || {};
    const mint = tok.address || baseId.replace(/^solana_/, "");
    const mcap = num(a.market_cap_usd) ?? num(a.fdv_usd);
    out.push({
      pool: a.address, mint, dex,
      name: tok.name || (a.name || "").split(" / ")[0] || "Unknown",
      symbol: tok.symbol || "?",
      image: tok.image_url || null,
      createdAt: a.pool_created_at,
      priceUsd: num(a.base_token_price_usd),
      mcap, fdv: num(a.fdv_usd),
      liquidity: num(a.reserve_in_usd),
      vol5m: num(a.volume_usd?.m5), vol1h: num(a.volume_usd?.h1), vol24h: num(a.volume_usd?.h24),
      change5m: num(a.price_change_percentage?.m5), change1h: num(a.price_change_percentage?.h1),
      buys5m: a.transactions?.m5?.buys ?? 0, sells5m: a.transactions?.m5?.sells ?? 0,
      buyers5m: a.transactions?.m5?.buyers ?? 0,
      curve: dex === "pumpswap" ? 100 : Math.min(100, ((mcap || 0) / GRADUATION_MCAP) * 100),
      migrated: dex === "pumpswap",
    });
  }
  return out;
}

async function fetchPage(page) {
  const r = await fetch(`${GT}/networks/solana/new_pools?page=${page}&include=base_token,dex`,
    { headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error("GeckoTerminal HTTP " + r.status);
  return parsePools(await r.json());
}

function toast(title, body) {
  const el = document.createElement("div");
  el.className = "toast";
  el.innerHTML = `<b>${esc(title)}</b><br>${esc(body)}`;
  $("toasts").appendChild(el);
  setTimeout(() => el.remove(), 9000);
}

function checkAlerts(records, firstLoad) {
  if (firstLoad || !$("alertsOn").checked) return;
  for (const t of records) {
    // Unusual volume: >$5k in 5m on a sub-graduation token, or watched token moving.
    const hot = (t.vol5m || 0) >= 5000 && !t.migrated;
    const watchedMove = watch.has(t.mint) && Math.abs(t.change5m || 0) >= 25;
    const key = t.pool + ":" + Math.floor(Date.now() / 300000);
    if ((hot || watchedMove) && !alerted.has(key)) {
      alerted.add(key);
      toast(hot ? "🔥 Unusual volume" : "👀 Watchlist move",
        `$${t.symbol} — 5m vol ${money(t.vol5m)}, mcap ${money(t.mcap)}, curve ${t.curve.toFixed(0)}%`);
    }
    if (t.migrated && !alerted.has("mig:" + t.pool)) {
      alerted.add("mig:" + t.pool);
      toast("🚀 Migration detected", `$${t.symbol} is trading on PumpSwap — liquidity ${money(t.liquidity)}`);
    }
  }
}

let firstLoad = true;
async function refresh() {
  if (paused) return;
  try {
    const pages = await Promise.allSettled([fetchPage(1), fetchPage(2)]);
    const fresh = pages.flatMap((p) => p.status === "fulfilled" ? p.value : []);
    if (!fresh.length) throw new Error(pages.find((p) => p.status === "rejected")?.reason?.message || "no data");
    for (const t of fresh) {
      if (!seenAt.has(t.pool)) seenAt.set(t.pool, Date.now());
      pools.set(t.pool, t);
    }
    // Keep the window bounded: newest 120 pools.
    if (pools.size > 120) {
      [...pools.values()].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
        .slice(120).forEach((t) => pools.delete(t.pool));
    }
    checkAlerts(fresh, firstLoad);
    firstLoad = false;
    $("status").textContent = "● live";
    $("status").classList.remove("err");
    $("statUpdated").textContent = new Date().toLocaleTimeString();
    render();
    if (selected) loadTrades(selected, true);
  } catch (e) {
    $("status").textContent = "⚠ " + e.message + " — retrying";
    $("status").classList.add("err");
    if (!pools.size) $("feed").innerHTML = `<p class="empty">Could not load GeckoTerminal data (${esc(e.message)}). Retrying every ${POLL_MS / 1000}s…</p>`;
  }
}

function filtered() {
  const q = $("q").value.trim().toLowerCase();
  const minMcap = parseFloat($("minMcap").value) || 0;
  const minVol = parseFloat($("minVol").value) || 0;
  const minCurve = parseFloat($("minCurve").value) || 0;
  let list = [...pools.values()].filter((t) =>
    (!q || t.name.toLowerCase().includes(q) || t.symbol.toLowerCase().includes(q) || t.mint.toLowerCase().includes(q)) &&
    (t.mcap || 0) >= minMcap && (t.vol1h || 0) >= minVol && t.curve >= minCurve &&
    (!$("watchOnly").checked || watch.has(t.mint)));
  const by = {
    new: (a, b) => new Date(b.createdAt) - new Date(a.createdAt),
    mcap: (a, b) => (b.mcap || 0) - (a.mcap || 0),
    vol: (a, b) => (b.vol1h || 0) - (a.vol1h || 0),
    curve: (a, b) => b.curve - a.curve,
    buys: (a, b) => b.buys5m - a.buys5m,
  };
  return list.sort(by[$("sort").value] || by.new);
}

function tokenCard(t) {
  const ch = t.change5m == null ? "—" : (t.change5m >= 0 ? "+" : "") + t.change5m.toFixed(1) + "%";
  return `<article class="token ${selected === t.pool ? "selected" : ""}" data-pool="${esc(t.pool)}" tabindex="0">
    <div class="token-top">
      <div><h3><span class="ticker">$${esc(t.symbol)}</span> ${esc(t.name)}
        ${t.migrated ? '<span class="badge">MIGRATED · PumpSwap</span>' : ""}
        ${(t.vol5m || 0) >= 5000 ? '<span class="badge hot">HOT</span>' : ""}</h3>
      <div class="addr">${esc(t.mint)} · ${age(t.createdAt)} old</div></div>
      <button class="star ${watch.has(t.mint) ? "on" : ""}" data-star="${esc(t.mint)}" title="Watchlist">${watch.has(t.mint) ? "★" : "☆"}</button>
    </div>
    <div class="grid">
      <div><small>Market cap</small>${money(t.mcap)}</div>
      <div><small>Volume 1h</small>${money(t.vol1h)}</div>
      <div><small>Buys / sells 5m</small><span class="pos">${t.buys5m}</span> / <span class="neg">${t.sells5m}</span></div>
      <div><small>Price 5m</small><span class="${(t.change5m || 0) >= 0 ? "pos" : "neg"}">${ch}</span></div>
      ${t.migrated ? `<div><small>PumpSwap liquidity</small>${money(t.liquidity)}</div>` : ""}
    </div>
    <div class="curve"><i style="width:${t.curve.toFixed(1)}%"></i></div>
    <div class="curve-label"><span>bonding curve (est.)</span><span>${t.curve.toFixed(0)}%${t.migrated ? " · graduated" : " of ~$69k"}</span></div>
    <div class="links">
      <a href="https://pump.fun/coin/${esc(t.mint)}" target="_blank" rel="noopener">pump.fun</a>
      <a href="https://dexscreener.com/solana/${esc(t.pool)}" target="_blank" rel="noopener">DexScreener</a>
      <a href="https://www.geckoterminal.com/solana/pools/${esc(t.pool)}" target="_blank" rel="noopener">GeckoTerminal</a>
      <a href="#" data-copy="${esc(t.mint)}">copy contract</a>
    </div>
  </article>`;
}

function render() {
  const all = [...pools.values()];
  $("statNew").textContent = all.filter((t) => !t.migrated).length;
  $("statMigrated").textContent = all.filter((t) => t.migrated).length;
  $("statVol").textContent = money(all.reduce((s, t) => s + (t.vol1h || 0), 0));
  const list = filtered();
  $("feedCount").textContent = `(${list.length} shown / ${all.length} tracked)`;
  $("feed").innerHTML = list.length ? list.map(tokenCard).join("")
    : '<p class="empty">No tokens match these filters yet — new launches appear here automatically.</p>';

  const migs = all.filter((t) => t.migrated)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 8);
  $("migrations").innerHTML = migs.length ? migs.map((t) =>
    `<div class="mig"><b>$${esc(t.symbol)}</b> ${esc(t.name)} · ${age(t.createdAt)}<br>
     mcap ${money(t.mcap)} · liquidity ${money(t.liquidity)} · 1h vol ${money(t.vol1h)}<br>
     <a href="https://dexscreener.com/solana/${esc(t.pool)}" target="_blank" rel="noopener">chart</a></div>`).join("")
    : '<p class="empty">No PumpSwap pools in the current window yet.</p>';

  const watched = all.filter((t) => watch.has(t.mint));
  $("watchlist").innerHTML = watched.length ? watched.map((t) =>
    `<div class="watch"><b>$${esc(t.symbol)}</b> mcap ${money(t.mcap)} · curve ${t.curve.toFixed(0)}% · 5m ${t.change5m == null ? "—" : t.change5m.toFixed(1) + "%"}</div>`).join("")
    : '<p class="empty">Star a token to watch it. Saved in this browser.</p>';
}

async function loadTrades(pool, quiet) {
  const t = pools.get(pool);
  if (!t) return;
  if (!quiet) $("tradeHint").textContent = `Loading trades for $${t.symbol}…`;
  try {
    const r = await fetch(`${GT}/networks/solana/pools/${pool}/trades`, { headers: { Accept: "application/json" } });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const j = await r.json();
    const rows = (j.data || []).slice(0, 15).map((d) => {
      const a = d.attributes;
      const usd = num(a.volume_in_usd);
      return `<div class="trade"><span class="${a.kind}">${a.kind === "buy" ? "🟢 BUY" : "🔴 SELL"}</span>
        <span>${money(usd)}</span><span>${age(a.block_timestamp)} ago</span>
        <a href="https://solscan.io/tx/${esc(a.tx_hash)}" target="_blank" rel="noopener">tx</a></div>`;
    });
    $("tradeHint").textContent = `$${t.symbol} — latest trades (auto-refreshes with the feed)`;
    $("trades").innerHTML = rows.length ? rows.join("") : '<p class="empty">No trades yet.</p>';
  } catch (e) {
    if (!quiet) $("tradeHint").textContent = "Trades unavailable: " + e.message;
  }
}

$("feed").addEventListener("click", (e) => {
  const star = e.target.closest("[data-star]");
  if (star) {
    const mint = star.dataset.star;
    watch.has(mint) ? watch.delete(mint) : watch.add(mint);
    localStorage.setItem("pumpscope-watch", JSON.stringify([...watch]));
    render(); return;
  }
  const copy = e.target.closest("[data-copy]");
  if (copy) { e.preventDefault(); navigator.clipboard?.writeText(copy.dataset.copy); toast("Copied", copy.dataset.copy); return; }
  if (e.target.closest("a")) return;
  const card = e.target.closest("[data-pool]");
  if (card) { selected = card.dataset.pool; render(); loadTrades(selected); }
});
for (const id of ["q", "minMcap", "minVol", "minCurve", "sort", "watchOnly"])
  $(id).addEventListener("input", render);
$("pauseBtn").addEventListener("click", () => {
  paused = !paused;
  $("pauseBtn").textContent = paused ? "Resume" : "Pause";
  $("status").textContent = paused ? "⏸ paused" : "● live";
  if (!paused) refresh();
});
$("refreshBtn").addEventListener("click", refresh);

refresh();
setInterval(refresh, POLL_MS);
