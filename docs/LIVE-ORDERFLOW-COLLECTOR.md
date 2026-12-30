# Live Upstox WebSocket V3 Tick Collector (No PC Required!)

`scripts/upstox-ws-collector.mjs` is a **zero-dependency** Node.js collector that connects to **Upstox Market Data Feed V3**, decodes official binary Protobuf frames, and records real live futures ticks (`ltp`, `qty`, `bestBid`, `bestAsk`, `tbq`, `tsq`, `oi`, `vtt`).

> **Important honesty note:** Upstox V3 does not send an exchange-stamped `buyer_initiated` boolean on ticks. The collector classifies each executed trade volume delta using the **Quote Rule** against the live best Bid/Ask (`ltp >= bestAsk` → **BUY**, `ltp <= bestBid` → **SELL**, with **Tick Rule** fallback inside the spread), and labels the source `UPSTOX_WS_V3_QUOTE_RULE`. This is far more accurate than OHLCV candle estimation.

---

## Option 1 — Always-On Cloud (Recommended — PC stays OFF)

Deploy `Dockerfile.collector` to any container host (uses < 180 MB RAM, zero npm install):

- **Oracle Cloud Always Free** (forever free ARM VM)
- **Render** / **Railway** / **Fly.io** (connect your GitHub repo `eswarreddy141-cloud/nifty-pro`, set Dockerfile path to `Dockerfile.collector`)

Set these environment variables on your cloud host:
```env
UPSTOX_ACCESS_TOKEN=your_upstox_access_token
COLLECTOR_PORT=8790
COLLECTOR_UNDERLYINGS=NIFTY,BANKNIFTY,FINNIFTY,MIDCPNIFTY
```
The collector automatically **sleeps outside NSE market hours** (`09:15–15:30 IST`, Mon–Fri) and reconnects automatically when NSE opens!

### Built-in Read-Only Endpoints
- `GET /health` — connection status, recorded tick count, live snapshots
- `GET /summary?market=NIFTY&minutes=180&tf=5` — real-time aggregated Buy/Sell volume, Delta, CVD, and 5-minute bars
- `GET /bars?market=BANKNIFTY&minutes=120&tf=5` — same for any tracked underlying

---

## Option 2 — Local PC Test (Optional)

```powershell
node scripts/upstox-ws-collector.mjs --self-test   # verify Proto3 decoder offline
node scripts/upstox-ws-collector.mjs --always      # connect even when testing after-hours
```
Ticks are stored locally in `data/upstox-ticks.sqlite` (WAL mode).

---

## Option 3 — Keep Using Zero-Cost Crypto Real-Time Data

Your live Vercel dashboard (`https://nifty-smart-pro.vercel.app`) **already** collects 100% real-time executed trades & 100-level order book for `BTCINR`, `ETHINR`, `SOLINR`, `XRPINR`, and `DOGEINR` 24/7 with no PC and no extra host needed.
