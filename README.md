# PumpScope — Real-Time pump.fun Monitoring Dashboard (Satwork SW-1002)

Static, dependency-free dashboard. No build step, no API keys.

## What it does
- **Live launch feed** — new Solana pools from the GeckoTerminal public API every 15s,
  filtered to `pump-fun` (bonding curve) and `pumpswap` (migrated), deduped by pool.
- **Market cap & volume** — market cap (FDV fallback, labelled in footer), 1h volume,
  5m price change, 5m buys/sells per token.
- **Bonding-curve progress** — bar + % estimated as market cap ÷ ~$69k graduation
  threshold; graduated tokens show 100% / MIGRATED.
- **Buy/sell flow** — click any token to load its latest trades (kind, USD size, age,
  Solscan tx link); auto-refreshes with the feed.
- **Migration detection + PumpSwap liquidity** — dedicated panel listing PumpSwap pools
  with reserve liquidity, market cap and volume; toast alert on new migration.
- **Filters / watchlist / alerts** — search, min market cap, min 1h volume, min curve %,
  sort (newest/mcap/volume/curve/buys), star-to-watch (localStorage), watchlist-only view,
  toast alerts for unusual 5m volume (≥$5k pre-graduation) and ≥25% watchlist moves.
- **Responsive** dark monospace UI; pause/resume and manual refresh; graceful
  retry banner if the API rate-limits or drops.

## Run / deploy
```bash
# local
python3 -m http.server 8000   # then http://localhost:8000
# deploy: drag this folder onto Vercel/Netlify, or `vercel --prod` (vercel.json included)
```
Any static host works — `index.html` + `styles.css` + `app.js` only.

## Data notes (honest limits)
- Source is GeckoTerminal `GET /networks/solana/new_pools` (pages 1–2) because
  pump.fun's frontend API is not publicly accessible; figures are exactly what
  GeckoTerminal reports, never invented.
- Curve % is an estimate from market cap vs the ~$69k graduation level, not the
  on-chain curve reserve. Liquidity (`reserve_in_usd`) is reported for PumpSwap
  pools and is usually null pre-graduation.
- Polling (15s) rather than websockets: the public API has no keyless socket feed;
  15s keeps well inside its rate limit. The fetch layer (`fetchPage`/`parsePools`)
  is isolated so a websocket source can drop in later.

## Files
`index.html` layout · `styles.css` theme · `app.js` data + rendering + alerts ·
`vercel.json` static deploy config.
