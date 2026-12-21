# Scanner API: reference for the algo

Written 21 Dec 2026. Backend: FastAPI on Render (free plan), base `https://stockscanner-efea.onrender.com`.
Frontend: Vercel. There is no auth on any endpoint. CORS only matters for browsers, not for the algo.

**Stable sources for the algo:**
1. The GitHub EOD files (§1).
2. `GET /api/live/one-red` (SSE, §2), read-only.

Everything else is internal to the scanner UI and may change without notice (§5).

---

## 1. EOD files on GitHub (recommended: never sleeps)

**Raw base URL:** `https://raw.githubusercontent.com/gouravvarfa/stockscanner/main/frontend/public/eod/`

**Files:**
- **`one_red.json`** (§1.1)
- **Live strategies:** `live_base.json` (per-stock RSI state for Live Strategies)
- **Scans:** `value_buy.json`, `cup.json`, `setup.json`
- **Sectors and rotation:** `weekly.json` (weekly sectors: quadrant Leading/…), `rotation.json`
- **Market and other data:** `market.json`, `flows.json` (FII/DII), `ratios.json`, `ratio_closes.json`, `events.json`, `numerology.json`
- **`candles/`**

**Writer:** the GitHub Action `.github/workflows/eod.yml` ("NSE EOD").
- It runs Mon–Fri at **19:15 IST**, with a retry at **21:15 IST** if the first run did not finish the day. It can also be started by hand (`workflow_dispatch`).
- It commits the files to `main`.
- On NSE holidays no new bhavcopy exists, so the files keep the last trading day.

**The list is final when** `data_as_of` equals the last trading day. Anything older is yesterday's list.

GitHub raw caching can be up to ~5 minutes. Poll at most every few minutes.

### 1.1 `one_red.json`

**Top level:**

| field | type | meaning |
|---|---|---|
| data_as_of | "YYYY-MM-DD" | last daily candle used (NSE trading day) |
| generated_at | ISO UTC | when the scan ran |
| source | str | "NSE bhavcopy (end of day)" |
| rules | obj | `{min_greens:3, min_move_pct:6.0, min_turnover_cr:5.0, min_price:20.0, lookback_sessions:6, higher:{"1w":{min_move_pct:12,lookback:3},"1M":{min_move_pct:20,lookback:2}}}` |
| strong_sectors | [{key,label,rsi:{d,w,m}}] | sectors with status "strong" |
| leading_sectors | [{key,label}] | the "Leading" quadrant of weekly.json |
| signals | [Signal] | One Red setups, 1d + 1w + 1M |
| watch | [Watch] | daily rallies still running (no red yet) |
| watch_hi | [WatchHi] | **new from tonight's run (21 Dec 2026)**: weekly / monthly running rallies, strong + leading sectors only |

**Signal fields:**

| field | type | meaning |
|---|---|---|
| symbol | str | NSE symbol |
| tf | "1d" \| "1w" \| "1M" | candle timeframe |
| status | "new" \| "waiting" \| "triggered" | new = red is the last candle; waiting = red 1..lookback candles ago, no breakout and no later red; triggered = the last candle traded above the red high |
| red_date | date | date of the red candle (weekly / monthly: its last trading day) |
| sessions_ago | int | candles since the red |
| red | [o,h,l,c] | the red candle |
| entry | float | red high + 0.05 |
| stop | float | red low |
| risk_pct | float | (entry − stop) / entry × 100 |
| greens | int | green candles in the rally before the red (dojis skipped) |
| rally_from | date | first candle of the rally |
| rally_pct | float | rally high / rally low − 1, in % |
| rsi_at_red | float\|null | RSI14 at the red candle (same tf) |
| triggered_on | date\|null | candle that broke the entry |
| close, change_pct, rsi | float | last close / day % / RSI14 now |
| above_sma20, rise_20d_pct | bool\|null, float\|null | daily only (null for 1w/1M) |
| turnover_cr | float | 20-day average traded value, ₹ crore |
| a_group, fno | bool | A Group member; in the NSE F&O list |
| strong_sector, leading_sector | bool | member of a strong sector / a Leading-quadrant sector |
| sector | str\|null | labels joined with ", " |

**Watch fields:** the common fields above plus `greens`, `rally_from`, `rally_pct`, `day_high`, `day_low`.

**WatchHi fields:**
- Top level: `{symbol, tf:"1w"|"1M", period:"2026-12-19/2026-12-25" (pandas W-FRI) | "2026-12" (month), turnover_cr, a_group, fno, strong_sector, leading_sector, sector}`.
- `cur`: `{greens, rally_pct, rally_from, open, high, low}`. This is the rally before the current, still-open period, plus that period's open, high and low so far.
- `nxt`: `{greens, rally_pct, rally_from}`. This is the rally that includes the current period, used when a new period starts.

**Sample signal (real, 18 Dec 2026 file):**
```json
{"symbol":"ACUTAAS","close":4253.6,"change_pct":4.13,"rsi":82.3,"above_sma20":null,"rise_20d_pct":null,"turnover_cr":169.8,"tf":"1M","status":"triggered","red_date":"2026-11-30","sessions_ago":1,"red":[4179.32,4195.19,3720.2,4085.0],"entry":4195.24,"stop":3720.2,"risk_pct":11.32,"greens":3,"rally_from":"2026-08-31","rally_pct":33.3,"rsi_at_red":81.3,"triggered_on":"2026-12-18","a_group":false,"fno":false,"strong_sector":false,"leading_sector":true,"sector":"Pharma, Healthcare"}
```

**Sample watch row:**
```json
{"symbol":"BLS","close":290.2,"change_pct":3.46,"rsi":83.1,"above_sma20":true,"rise_20d_pct":35.6,"turnover_cr":163.5,"greens":3,"rally_from":"2026-12-16","rally_pct":26.1,"day_high":295.01,"day_low":276.25,"a_group":false,"fno":false,"strong_sector":false,"leading_sector":false,"sector":null}
```

### 1.2 One Red rules (`backend/eod/one_red_scan.py`)

- **Universe:** every NSE stock.
  - Daily bars come from the bhavcopy, split- and bonus-adjusted.
  - Liquid only: 20-day average turnover ≥ ₹5 cr and close ≥ ₹20.
- **Rally:** the run of green candles (close > open) just before a candle. Dojis (close == open) neither count nor break the run.
  - Needs ≥ 3 greens.
  - The move (highest high / lowest low of the run − 1) must be ≥ 6% on 1d, ≥ 12% on 1w and ≥ 20% on 1M.
- **One Red:** the first red candle (close < open) after such a rally.
  - Only the most recent red counts.
  - It is valid for `lookback` candles: 6 on 1d, 3 on 1w, 2 on 1M.
- **Lifecycle:**
  - new → waiting: each later candle with no break and no red.
  - → triggered: on the candle whose high > red high. It is listed on that candle only and dropped the next day.
  - → dropped: a later red closes first, or the lookback runs out.
- **Weekly / monthly:** the same rules on candles built from the daily bars (week ends Friday, W-FRI; calendar month).

---

## 2. Live SSE: `GET /api/live/one-red`

Server-Sent Events, text/event-stream. Each event is `event: <name>` plus `data: <json>`.
- It uses the scanner's Angel One WebSocket. No REST calls are made per client.
- **Setups watched:** strong- and leading-sector setups only, from the GitHub `one_red.json` (refetched every 10 minutes).
  - pending: status new or waiting, max 150.
  - watch: daily rallies, max 150, plus watch_hi (weekly / monthly), max 150.

**Events:**

| event | when | data |
|---|---|---|
| status | first message; again when the market closes | `{"market":"MARKET_OPEN","as_of":"2026-12-18","setups":42,"symbols":180}`. When closed: `{"market":"MARKET_CLOSED"}` (other states: PRE_OPEN etc.). On error: `{"market":..., "error":"One Red list unavailable"}`. The stream ends after a non-open status. |
| triggers | on connect (today's earlier hits, `"earlier":true`) and whenever a pending setup's live LTP ≥ entry | `{"t":[{"key":"SYM:1d","symbol","tf","entry","stop","red_date","fno","leading_sector","strong_sector","sector","ltp","at":"HH:MM:SS"}], "earlier"?:true}`. Once per setup per day (held in server memory). |
| quotes | every ~2 s, changed prices only | `{"q":{"SYMBOL":ltp,...}}` |
| forming | **new.** In market hours, whenever the set (symbol, tf, entry, stop) changes. After the close, once, with `"final":true` | `{"rows":[Forming], "final"?:true}` |

**Forming row fields:**
`{symbol, tf:"1d"|"1w"|"1M", greens, rally_pct, rally_from?, turnover_cr?, a_group?, fno, leading_sector, strong_sector, sector, ltp, open, high, low, entry, stop, risk_pct}`.

**How a forming row is built:**
- The rule is: live LTP < open of the current candle.
- 1d uses today's open, high and low.
- 1w / 1M use the period so far: `open` = period open, `high` = max(period high, today high), `low` = min(...).
- entry = high + 0.05, stop = low.
- Before the close it is **provisional**: the candle can turn green and drop off.

**Real sample after the close (21 Dec 2026, 1d):**
```json
{"rows":[{"symbol":"CENTUM","greens":5,"rally_pct":22.3,"fno":false,"leading_sector":true,"strong_sector":true,"sector":"Defence","ltp":5221.9,"open":5300.0,"high":5394.6,"low":5195.0,"entry":5394.65,"stop":5195.0,"risk_pct":3.7},
 {"symbol":"SUNPHARMA","greens":6,"rally_pct":13.8,"fno":true,"leading_sector":true,"strong_sector":true,"sector":"Pharma, Healthcare","ltp":2160.0,"open":2170.8,"high":2182.2,"low":2150.1,"entry":2182.25,"stop":2150.1,"risk_pct":1.47}],"final":true}
```
Rows made before the 1w / 1M rollout have no `tf` field; treat a missing `tf` as "1d".

### Reliability

- **Render free plan sleeps** after ~15 minutes without traffic.
  - The first request then takes 30–60 s, and the stream can 404 / 502 while Render restarts during a deploy.
  - Reconnect after 10 s on any error or close.
- **In-memory state** (today's triggers and the forming list) is lost on restart.
  - After the close, a fresh server rebuilds the final forming list from Angel's snapshot (subscribe, wait ≤ 10 s).
  - Triggers from before a restart are not replayed.
- **Angel One outage:** quotes stop. No triggers or forming rows are invented, and the status stays open.
- **Holidays and weekends:** status is MARKET_CLOSED.
  - The post-close snapshot then shows the last session's candle.
  - Check with your own trading calendar.
- **Final list for a day:** the evening `one_red.json` with `data_as_of` = that day. This is the source of truth.

---

## 3. Recommended use for the algo

- **Safest:** the GitHub `one_red.json` (signals, status new / waiting) plus your own entry check. Unchanged.
- **Optional, same day:** take `forming` with `final:true` after 15:30, or the 15:25–15:30 rows. Treat them as status "new". The evening file confirms them.

---

## 4. Versioning and upcoming changes

- **No version field yet.** Detect changes by the presence of fields.
  - `watch_hi` (from 21 Dec 2026) and `tf` on forming rows are additive.
  - Existing fields will not be renamed.
- **Weekly / monthly forming:** live as soon as the first file with `watch_hi` is written, tonight (21 Dec 2026) at 19:15.

---

## 5. All endpoints

Base: `https://stockscanner-efea.onrender.com`. **S** = stable read-only for the algo, **I** = internal to the UI.

| Method | Path | Kind | Use |
|---|---|---|---|
| GET | /api/live/one-red | SSE | **S**: §2 |
| GET | /api/live/status | REST | **S**: live feed connection and market state |
| GET | /api/live/heatmap | SSE | I: live sector heatmap quotes |
| GET | /api/live/strategies | SSE | I: prices for Live Strategies (maths runs in the browser on live_base.json) + Minor GFS states |
| GET | /api/live/stream/{symbol} | SSE | I: live candles for one chart |
| GET | /api/chart/candles | REST | I: chart OHLC (query symbol, timeframe…) |
| GET | /api/options/underlyings, /api/options/chain, /api/options/sahi | REST | I: option simulator |
| GET | /api/options/stream | SSE | I: option chain stream (Angel + SAHI) |
| POST/GET | /api/one-red/runs, /runs/{job_id}, /results/{symbol}, /stock-runs, /stock-results/{job_id}[/{tf}] | REST | I: One Red backtests |
| POST/GET | /api/system-one/backtest, /api/gfs/backtest, /api/advanced-gfs/backtest, /api/gfs50/backtest (+ /{id}/export) | REST | I: strategy backtests |
| GET/POST | /api/top-bottom/* (equity/futures search, backtest, trades, equity, export) | REST | I |
| POST/GET | /api/breakout15/* | REST | I |
| GET/POST | /api/weekly-sectors/sectors, /run, /run/{job_id}, /export, /pdf | REST | I |
| GET/POST | /api/range-analysis/search, /stock/{symbol}, /export | REST | I |
| GET/POST | /api/scan/start, /fresh, /jobs, /jobs/{id}[/partial\|/progress\|/results\|/forget\|/cancel], /cache/{type} | REST | I: heavy scans; **never start these from the algo** |
| GET | /api/ranking/latest, /top, /strategy/{s}; /api/history[...]; /api/logs; /api/scanner/strategies | REST | I |
| GET/PUT/POST | /api/config[...] | REST | I |
| GET/POST | /api/expiry/angelone/status, /test-connection, /connect, /disconnect | REST | I: **never call** (scanner's Angel session) |
| POST/GET | /api/tradingview/webhook, /status, /signals | REST | I |
| GET/POST | /api/gann-time/* | REST | I (local only) |

Rate limits: there is no server-side limit, but this is a free Render instance and Angel One limits are shared with the scanner. Keep at most one SSE connection and poll GitHub files every few minutes at most.
