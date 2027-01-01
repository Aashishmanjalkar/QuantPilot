# QuantPilot

**Go back to a past date, see which Indian stocks were breaking out that day, and trade them
forward with virtual money.**

Looking at an old chart, every good trade seems obvious. QuantPilot hides what came next. You
choose the stock, the stop loss and the target using only what was known that day, then step
forward and see how the trade turns out.

It runs on your own computer with virtual money. An account is optional: sign in with Google or
an email and password to keep your wallets and backtests and open them on any device. Results are historical
simulations, not investment advice.

## Try it

A short demo video opens on your first visit to the home page; **How it works** plays it again.

You need Docker with Compose, and Git.

```sh
git clone https://github.com/Aashishmanjalkar/QuantPilot.git
cd QuantPilot
docker compose up -d --build --wait
```

Open http://localhost:3000/scanner and:

1. **Scan a past day.** Keep the default date, 1 June 2021, and press **Scan Nifty 200**. The
   first scan of a date downloads prices for every stock and can take a few minutes. Later
   scans of that date are much faster.
2. **Pick a stock.** Press **Open chart** on any match. The chart stops at the scan day, and you
   get a ₹1,00,000 virtual wallet for that trade.
3. **Plan the trade.** Set a stop loss and a target on the chart, then place the buy order. It
   fills at the next trading day's open.
4. **Move forward** by a day, week or month until your stop or target is hit.

Prices come from Yahoo Finance, so this needs an internet connection. To run offline, copy
`.env.example` to `.env` and set `QUANT_DATA_PROVIDER=fixture`: the backtests then work with one made-up stock,
`DEMO` (2022–2023), but the scanner has no stocks to scan.

## What it does

| Feature            | Page                | What you can do                                                                                                                       |
| ------------------ | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Breakout scanner   | `/scanner`          | Scan the Nifty 200 or Nifty 500 as of a past day for stocks breaking, or close to, their N-day or all-time high, with a volume filter |
| Stock replay       | `/scanner/backtest` | Trade one scanned stock forward from the scan day, with its own wallet                                                                |
| Trading simulator  | `/simulator`        | Trade several stocks from one shared wallet, with a trade history and daily results                                                   |
| Strategy backtests | `/strategies`       | Test RSI or channel breakout rules on one stock, and see returns, drawdown, win rate, the equity curve and every trade on the chart   |
| Profile            | `/profile`          | Sign in, and find your simulator wallet, stock replays and backtests in one place                                                     |
| Market chart       | `/`                 | Search for a company, view its price and volume, and watch the demo                                                                   |

## How it keeps results honest

- **No peeking at the future.** A decision made at one day's close fills at the next day's open.
- **The worse case wins.** If one day's prices reach both your stop and your target, the stop
  counts as hit first. If the price gaps past your stop, you get the worse opening price.
- **Costs are included.** Each buy and sell is charged, and you can change the rates for the
  simulator and the backtests.
- **The rules are tested.** The backtest engine's timing and cost rules are checked against
  results worked out by hand.

## Known limits

- **Survivorship bias.** Scans use today's index members for every past date. Companies that
  have since left the index are missing, so results can look better than they really were.
- **Simple costs.** Costs are a flat percentage, not itemised STT, stamp duty, GST and brokerage.
- **Daily prices only.** There is no intraday data.
- **Unofficial data source.** Prices come through [yfinance](https://github.com/ranaroussi/yfinance),
  which can have gaps or stop working, and which describes Yahoo's API as for personal use.
- **No password reset yet.** QuantPilot sends no email. If you forget your password, signing in
  with Google on the same address opens the same account.
- **Guest wallets live in your browser** and are lost if you clear its data. Signing in moves them
  to your account.

## Put it online

QuantPilot can run on Cloudflare: the web app and API as Workers, the database as D1 (Cloudflare's
managed SQLite), and the Python service as a Container. Containers need the Workers Paid plan, from
$5 a month. The steps are in [deployment](docs/deployment.md).

It is also set up for Vercel, as one project with a hosted SQLite database (Turso); see
[Vercel deployment](docs/deployment-vercel.md).

Before opening it to others, check your data rights: the price and news sources above are meant for
personal use.

## How it's built

```text
Next.js web app ──HTTP + WebSocket──> Express API ──HTTP──> Python (FastAPI) service
                                          │                    scanner, backtest engine
                                       SQLite
```

| Path              | What                                                                      |
| ----------------- | ------------------------------------------------------------------------- |
| `apps/web`        | Next.js pages, charts and the simulator's trading rules                   |
| `apps/api`        | Express API: accounts, SQLite storage, backtest jobs, live progress       |
| `services/quant`  | FastAPI service: market data, scanner, indicators and backtest engine     |
| `packages/shared` | TypeScript types and Zod checks generated from the Python strategy schema |
| `e2e`             | Playwright tests that run against the full stack                          |

CI runs linting, type checks, unit, integration and browser tests on every pull request.

More detail: [architecture](docs/architecture.md), [engineering rules](docs/engineering.md),
[testing](docs/testing.md), [local setup](docs/environment.md), [deployment](docs/deployment.md)
and [design decisions](docs/adr/README.md).

## License

The code is under the [MIT License](LICENSE). The bundled fonts keep their own
[Open Font License](apps/web/src/app/fonts), and market data is subject to its provider's terms.
