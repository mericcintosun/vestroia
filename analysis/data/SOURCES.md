# Data sources

All data is real exchange data. Nothing is interpolated, filled or synthesised. Gaps are reported, not repaired.

Symbol: MONUSDT is Monad's MON token on Bybit spot. The opening daily candle is 2025-11-24 (launch day, opening 0.005 during the listing auction, close 0.03048); the price level (0.03 to 0.05 at launch, 0.008 in December 2026) is consistent with the token launched at a public sale price of 0.025 on 2025-11-24. Note that the Bybit public-trade directory also lists 2024 files for a symbol of the same name; those are not used.

## Files

| File | Exchange | Endpoint | Symbol | Interval | Start timestamp | Last timestamp | Rows | Gaps | Fetched (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| data/raw/bybit-spot-MONUSDT-1m-2025-11.csv | Bybit | https://api.bybit.com/v5/market/kline?category=spot&symbol=MONUSDT&interval=1&start=<ms>&end=<ms>&limit=1000 | MONUSDT | 1m | 2025-11-24T15:00:00Z | 2025-11-30T23:59:00Z | 9180 | none | 2026-12-05T07:56:02Z |
| data/raw/bybit-spot-MONUSDT-1m-2025-12.csv | Bybit | https://api.bybit.com/v5/market/kline?category=spot&symbol=MONUSDT&interval=1&start=<ms>&end=<ms>&limit=1000 | MONUSDT | 1m | 2025-12-01T00:00:00Z | 2025-12-31T23:59:00Z | 44640 | none | 2026-12-05T07:56:02Z |
| data/raw/bybit-spot-MONUSDT-1m-2026-01.csv | Bybit | https://api.bybit.com/v5/market/kline?category=spot&symbol=MONUSDT&interval=1&start=<ms>&end=<ms>&limit=1000 | MONUSDT | 1m | 2026-01-01T00:00:00Z | 2026-01-31T23:59:00Z | 44640 | none | 2026-12-05T07:56:02Z |
| data/raw/bybit-spot-MONUSDT-1m-2026-02.csv | Bybit | https://api.bybit.com/v5/market/kline?category=spot&symbol=MONUSDT&interval=1&start=<ms>&end=<ms>&limit=1000 | MONUSDT | 1m | 2026-02-01T00:00:00Z | 2026-02-28T23:59:00Z | 40320 | none | 2026-12-05T07:56:02Z |
| data/raw/bybit-spot-MONUSDT-1m-2026-03.csv | Bybit | https://api.bybit.com/v5/market/kline?category=spot&symbol=MONUSDT&interval=1&start=<ms>&end=<ms>&limit=1000 | MONUSDT | 1m | 2026-03-01T00:00:00Z | 2026-03-31T23:59:00Z | 44640 | none | 2026-12-05T07:56:02Z |
| data/raw/bybit-spot-MONUSDT-1m-2026-04.csv | Bybit | https://api.bybit.com/v5/market/kline?category=spot&symbol=MONUSDT&interval=1&start=<ms>&end=<ms>&limit=1000 | MONUSDT | 1m | 2026-04-01T00:00:00Z | 2026-04-30T23:59:00Z | 43200 | none | 2026-12-05T07:56:02Z |
| data/raw/bybit-spot-MONUSDT-1m-2026-05.csv | Bybit | https://api.bybit.com/v5/market/kline?category=spot&symbol=MONUSDT&interval=1&start=<ms>&end=<ms>&limit=1000 | MONUSDT | 1m | 2026-05-01T00:00:00Z | 2026-05-31T23:59:00Z | 44640 | none | 2026-12-05T07:56:02Z |
| data/raw/bybit-spot-MONUSDT-1m-2026-06.csv | Bybit | https://api.bybit.com/v5/market/kline?category=spot&symbol=MONUSDT&interval=1&start=<ms>&end=<ms>&limit=1000 | MONUSDT | 1m | 2026-06-01T00:00:00Z | 2026-06-30T23:59:00Z | 43200 | none | 2026-12-05T07:56:02Z |
| data/raw/bybit-spot-MONUSDT-1m-2026-07.csv | Bybit | https://api.bybit.com/v5/market/kline?category=spot&symbol=MONUSDT&interval=1&start=<ms>&end=<ms>&limit=1000 | MONUSDT | 1m | 2026-07-01T00:00:00Z | 2026-07-31T23:59:00Z | 44640 | none | 2026-12-05T07:56:02Z |
| data/raw/bybit-spot-MONUSDT-1m-2026-08.csv | Bybit | https://api.bybit.com/v5/market/kline?category=spot&symbol=MONUSDT&interval=1&start=<ms>&end=<ms>&limit=1000 | MONUSDT | 1m | 2026-08-01T00:00:00Z | 2026-08-31T23:59:00Z | 44640 | none | 2026-12-05T07:56:02Z |
| data/raw/bybit-spot-MONUSDT-1m-2026-09.csv | Bybit | https://api.bybit.com/v5/market/kline?category=spot&symbol=MONUSDT&interval=1&start=<ms>&end=<ms>&limit=1000 | MONUSDT | 1m | 2026-09-01T00:00:00Z | 2026-09-30T23:59:00Z | 43200 | none | 2026-12-05T07:56:02Z |
| data/raw/bybit-spot-MONUSDT-1m-2026-10.csv | Bybit | https://api.bybit.com/v5/market/kline?category=spot&symbol=MONUSDT&interval=1&start=<ms>&end=<ms>&limit=1000 | MONUSDT | 1m | 2026-10-01T00:00:00Z | 2026-10-31T23:59:00Z | 44640 | none | 2026-12-05T07:56:02Z |
| data/raw/bybit-spot-MONUSDT-1m-2026-11.csv | Bybit | https://api.bybit.com/v5/market/kline?category=spot&symbol=MONUSDT&interval=1&start=<ms>&end=<ms>&limit=1000 | MONUSDT | 1m | 2026-11-01T00:00:00Z | 2026-11-30T23:59:00Z | 43200 | none | 2026-12-05T07:56:02Z |
| data/raw/bybit-spot-MONUSDT-1m-2026-12.csv | Bybit | https://api.bybit.com/v5/market/kline?category=spot&symbol=MONUSDT&interval=1&start=<ms>&end=<ms>&limit=1000 | MONUSDT | 1m | 2026-12-01T00:00:00Z | 2026-12-05T07:59:00Z | 6240 | none | 2026-12-05T08:01:49Z |
| data/raw/bybit-spot-MONUSDT-trades-2026-11-23.csv | Bybit | https://public.bybit.com/spot/MONUSDT/MONUSDT_2026-11-23.csv.gz (static daily file, not a REST endpoint) | MONUSDT | tick trades | 2026-11-23T00:00:00.656Z | 2026-11-23T23:59:37.969Z | 39020 | not applicable (trade ticks) | 2026-12-05T07:56:02Z |
| data/raw/bybit-spot-MONUSDT-trades-2026-11-24.csv | Bybit | https://public.bybit.com/spot/MONUSDT/MONUSDT_2026-11-24.csv.gz (static daily file, not a REST endpoint) | MONUSDT | tick trades | 2026-11-24T00:00:00.147Z | 2026-11-24T23:59:57.549Z | 92783 | not applicable (trade ticks) | 2026-12-05T07:56:02Z |
| data/raw/bybit-spot-MONUSDT-trades-2026-11-25.csv | Bybit | https://public.bybit.com/spot/MONUSDT/MONUSDT_2026-11-25.csv.gz (static daily file, not a REST endpoint) | MONUSDT | tick trades | 2026-11-25T00:00:00.348Z | 2026-11-25T23:59:23.882Z | 79570 | not applicable (trade ticks) | 2026-12-05T07:56:02Z |
| data/raw/gate-spot-MON_USDT-1m-crosscheck.csv | Gate.io | https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=MON_USDT&interval=1m&from=<s>&to=<s> | MON_USDT | 1m | 2026-11-29T02:21:00Z | 2026-12-05T08:20:00Z | 9000 | none | 2026-12-05T08:23:08Z |
| data/mon-usd-1m.csv | Bybit (merged from the monthly raw files, sorted, de-duplicated) | see raw files | MONUSDT | 1m | 2025-11-24T15:00:00Z | 2026-12-05T07:59:00Z | 541020 | none | 2026-12-05T08:23:08Z (merged) |
| data/ticks-2026-11-23_25.csv | Bybit (all trades of the three trade files, sorted by time then trade id; columns timestamp_ms,price, the exchange's own price strings) | see trade files | MONUSDT | tick trades | 2026-11-23T00:00:00.656Z | 2026-11-25T23:59:23.882Z | 211373 | not applicable (trade ticks) | 2026-12-05T08:23:08Z (derived) |

data/raw/ is not committed (it is re-created by `node src/fetch.ts`); data/mon-usd-1m.csv, data/ticks-2026-11-23_25.csv and data/meta.json are committed and are the only data files the backtest and the scenarios read.

Candle columns: `time` is unix seconds at the start of the candle; prices are the exchange's own decimal strings. Bybit returns a zero-volume candle (open = high = low = close = previous close) for a minute without trades; those rows are the exchange's own and are kept.

## Coverage

- 1-minute history: 2025-11-24T15:00:00Z to 2026-12-05T07:59:00Z (last complete minute before the UTC hour of the fetch), 541020 candles.
- 1-minute gaps: none.
- Sub-minute data: real trade ticks for 2026-11-23, 2026-11-24 and 2026-11-25 UTC (2026-11-23: 39020 trades; 2026-11-24: 92783 trades; 2026-11-25: 79570 trades); the committed file data/ticks-2026-11-23_25.csv holds them as timestamp_ms,price. Binance spot 1-second klines exist only from its MON listing on 2026-12-02 and were not used.

## Sanity checks

| Check | Expected (from news, approximate) | Observed |
| --- | --- | --- |
| 2026-11-12 close (end of day) | about 0.0173 | 0.01733 (candle 2026-11-12T23:59:00Z) |
| 2026-11-23 close (end of day) | about 0.0115 | 0.01155 (candle 2026-11-23T23:59:00Z) |
| 2026-11-24 close (end of day) | about 0.0095 | 0.00946 (candle 2026-11-24T23:59:00Z) |
| 2026-11-25 close (end of day) | about 0.0111 | 0.01108 (candle 2026-11-25T23:59:00Z) |

- Trade-versus-kline consistency: last trade price in each minute vs kline close: 4268 minutes compared, 4219 identical, max relative difference 0.108%.
- Cross-exchange: Gate.io 1m vs Bybit 1m close, 2026-11-29T02:21:00Z to 2026-12-05T08:20:00Z, 8121 minutes with Gate volume: mean abs diff 0.070%, max 2.81%, 100.0% within 1%.

## Endpoints tried

Bybit v5 kline, OKX history-candles, Binance klines, Gate.io candlesticks, MEXC klines, Coinbase Exchange candles and KuCoin candles all answered for MON. Binance has MONUSDT only from 2026-12-02 (opening daily candle). Coinbase MON-USD daily history starts 2025-12-21 (checked with 86400-second candles). Gate.io 1m and 10s history is limited to the latest 10000 points (error `Candlestick too long ago. Maximum 10000 points ago are allowed`), so it is used only for the cross-check. Bybit gives 1m history from launch and tick trades for the unlock days, so it is the primary source.
