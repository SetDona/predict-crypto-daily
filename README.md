# Predict Crypto Daily

A dashboard of Binance daily candles (BTC, ETH, BNB, SOL, XRP vs USDT) for one month at a time, with
same-day High/Low labels and a next-day range estimate that is backtested on recent days.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (dates, parsing, formatting, forecast/backtest)
npm run build      # type-check + production build into dist/
```

In development, requests to `/binance/...` are proxied to `https://data-api.binance.vision`
(see `vite.config.ts`), so you don't run into CORS problems. For a production build, set
`VITE_BINANCE_BASE=https://data-api.binance.vision` (see `.env.example`) or put your own proxy in front.

## Binance Spot Testnet (optional, read-only)

The **Testnet** button in the header shows your [Spot Testnet](https://testnet.binance.vision) demo account:
balances (valued in USDT at testnet prices), fees, whether trading is allowed, and recent orders for the pair on
screen. It is read-only: only GET requests are exposed, so it can't place or cancel orders.

1. Log in to testnet.binance.vision and generate an HMAC API key.
2. Put it in `.env.local` (gitignored). No `VITE_` prefix, so it never reaches the browser:

   ```bash
   BINANCE_TESTNET_KEY=...
   BINANCE_TESTNET_SECRET=...
   ```

3. Restart `npm run dev`.

The browser calls `/testnet/status`, `/testnet/account` and `/testnet/orders?symbol=ETHUSDT` on the dev server;
`server/testnet.ts` signs the request (HMAC-SHA256) and forwards it to the testnet. It works **only with
`npm run dev`**; a production build has no server, so the panel says so.

Keep in mind: the testnet is a separate market, so its prices don't match the real ones (or the chart and
the wallet); test funds have no value; and the testnet is reset about once a month, which can delete your key.

## How it works

| Area | File |
|---|---|
| Binance fetch, parsing (strings → numbers), error mapping, month cache | `src/api/binance.ts` |
| UTC month ranges, leap years, "today" in UTC | `src/lib/dates.ts` |
| Forecast and backtest | `src/lib/forecast.ts` |
| Chart (Candles / Line / Area, labels, volume) | `src/components/PriceChart.tsx` |
| Tomorrow's estimate line | `src/components/EstimateLine.tsx` |
| Testnet signing proxy (dev server only) | `server/testnet.ts` |
| Testnet panel | `src/components/Testnet.tsx`, `src/hooks/useTestnet.ts`, `src/api/testnet.ts` |

**One request per coin and month** for the chart and tiles: the month, about 62 days before it, and the day
after it. Past months are cached for the session; the current month is
always re-fetched.

**Label rule.** `High − open` and `Low − open`, always using the same day's open, so High is never negative and Low
never positive. Decimals depend on the price: ≥1000 → 0, ≥10 → 1, ≥1 → 2, otherwise 4.

**Tomorrow's estimate.** One line under the summary, always for **tomorrow** whichever month or day you're
viewing: `High +36 ~ +63 · Low −30 ~ −68`, where each range is *typical ~ stretch*: the median and 80th
percentile of `(high − open)/open` and `(open − low)/open` over the last 30 completed days, applied to
tomorrow's estimated open (today's live price). It uses the coin's own last ~62 daily candles up to today
(a separate request from the month on screen). Today's unfinished candle is never part of the history, and the
forecast never uses future data (there's a test for this). Hover the line for the exact date window.

**Live stream.** Today's candle streams from
`wss://data-stream.binance.vision/ws/<symbol>@kline_1d` (Binance pushes it about every 2 s). The stream reconnects
with exponential backoff, when the browser comes back online, and when it goes silent for 20 s. After each
reconnect it refetches in the background to fill any gap. At midnight UTC the closed candle is finalised and
the new day is appended. There's no status badge; instead, placing a prediction is disabled whenever the live price is stale. The stream always feeds the forecast (tomorrow's estimated open); the chart and tiles only change
when the current month is on screen, since past months are final.

**Summary tiles follow the active day.** Open, High, Low, Volume and the big price show the active day:
today by default in the current month, day 1 when you open another month. Click a day on the chart (or Tab to it
and press Enter) to make it active; hovering only highlights. Switching coin keeps the day.
High/Low are measured from that day's open (`high − open`, `low − open`).

**High / Low times.** Daily candles don't record *when* the high or low happened, so the app drills down on the
day of the extreme: 24 hourly candles → the hour → 60 one-minute candles → the first minute that reached the value
(two small requests per tile, cached). Times are shown in your own time zone. While today holds the month's
high or low, the lookup waits for the live value to hold for 4 s before asking again.

**Prediction wallet (virtual money).** Under the estimate, *Predict today* places a bet on the coin on screen:
pick **High** or **Low**, a target distance and an amount **in coins** (e.g. 0.5 ETH). The entry is the live price
at that moment.
- High +T wins `T × amount` as soon as the price reaches `entry + T`; if it never does, it settles at the day's close
  with `(close − entry) × amount` (can be negative). Low mirrors it. No stop-loss.
- **Close early:** each open prediction has a *Close* button (with a confirm showing the price and result). It first
  checks the minutes since the last check, so a target that was already reached still wins at the target; otherwise it
  settles at the live price (coin on screen) or Binance's latest one-minute close (other coins).
- **Futures costs** (on by default; *Futures costs* in the wallet drawer): a High is a long and a Low a short, as on
  Binance USDⓈ-M Futures. Fees are charged on `price × amount`: taker (0.05%) to open, maker (0.02%) when the target
  fills (a limit take-profit), taker when it ends at the day close or you close it. Funding is charged at 00:00,
  08:00 and 16:00 UTC while a bet is open, on `entry × amount` at a fixed rate (default 0.01% per 8 h): longs pay,
  shorts receive. The real funding rate changes every period and isn't available here (fapi.binance.com), so it's an
  estimate. Each bet keeps the rates it was placed with (`rates`); results show the net, with fees and funding under it.
  Settings are in `localStorage` (`pcd.costs.v1`). Bets placed before this feature have no costs.
- Status: **Betting** while open; once settled **Win** or **Lose** by the money result after costs (a close above the
  entry on a High is a win even without reaching the target, as long as it covers the fees).
- One **open** High and one open Low per coin at a time: while a bet is running that side is locked ("High · open",
  also across browser tabs, which stay in sync). Once it ends (target hit, day close, or closed by you) you can place
  a new one the same day; every bet keeps its own result. Placing is disabled unless the live price is fresh.
- *Your predictions*, under the form, lists every open prediction (all coins, with progress toward the target and
  the live result for the coin on screen) plus today's settled ones; *Full history* opens the wallet drawer.
- Live results for every coin you have an open prediction on: besides the coin on screen, one combined stream
  (`/stream?streams=btcusdt@kline_1d/…`) follows all other coins with open predictions, so *now* results, *Close* at
  the live price and instant target hits work whichever coin you're viewing.
- Settlement: live ticks for those coins, plus one-minute candles from Binance for every open bet (checked on
  start, every minute and when the tab becomes visible), so bets on other coins or left open overnight still settle.
  The minute the bet was placed in is skipped, because it contains prices from before the bet.
- The wallet (header) is a starting balance (default **$1,000**) plus every settled result after costs. *Reset wallet*
  deletes all predictions and starts again from an amount you pick (`localStorage` key `pcd.wallet.v1`). The drawer
  lists open bets and history, filters by coin, shows available balance and margin in use, and has Export / Import
  (JSON backup) and Reset.
- **Leverage (isolated margin).** Pick 1×–125× next to the amount (remembered in `pcd.leverage.v1`, default 10×).
  Margin = `entry × amount ÷ leverage`; margin + the opening fee must fit in the available balance (balance − margin
  and opening fees of open bets), otherwise *Place* is disabled and the form shows the largest amount that fits.
  Leverage doesn't change the result of a price move (the amount is in coins); it changes how much balance is locked
  and the **liquidation price**: Binance's isolated formula `long = entry × (1 − 1/L) ÷ (1 − MMR)`,
  `short = entry × (1 + 1/L) ÷ (1 + MMR)` with MMR 0.5%. Reaching it ends the bet as *liquidated* and the whole margin
  plus the opening fee is lost. Simplifications: one MMR for every coin and size, last price instead of mark price,
  and a one-minute candle that touches both the target and the liquidation price counts as liquidated.
- The predictions table has **Fee open** (taker on entry × amount), **Fee close** (shown once the bet closes: maker on a
  target fill, taker at the day close or when you close it, none when liquidated; while open it shows "—" and the
  hover says what it would be). Hover a fee for the calculation (price × amount × rate) and the total and a **Funding** column (received + or paid − so far; hover an open bet for
  the next funding time and amount). Data lives in `localStorage`
  (`pcd.bets.v1`), so clearing site data erases it: export a backup.

**Coin picker.** It lists popular coins, and you can type any symbol (`wif`, `WIFUSDT` and `wif/usdt` all work);
it's always paired with USDT. A typed coin is saved to *Recent* (`localStorage` key `pcd.recentCoins.v1`,
max 12) only after Binance returns data for it, so typos and unknown pairs (Binance error `-1121`) never get saved.

**Backtest.** Each of the last 30 days is checked against bands built from the 30 days before it. Highs and lows
are scored separately, with a target of about 80% each. If you combined them, a correct forecast would only score
about 64%. The verdict judges each side on its own: if either side is below 70% it's too narrow, if either is
above 90% it's too wide, and it names which side.

This shows how far the price may move, not which way. It's not trading advice.

## Times

Binance daily candles open at 00:00 UTC, which is 07:00 in Phnom Penh (UTC+7). Days and chart dates are UTC; the High/Low times are shown in your own time zone.
