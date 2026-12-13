# Order Kill Switch

Cancel working [Charles Schwab](https://developer.schwab.com) orders without opening each ticket. Global **Super God** buttons act on every ticker. Each underlying that still has a working order gets the same buttons, plus an expandable order list with a cancel button on each row.

The browser never sees the app secret or the OAuth tokens. A small Express server exchanges the authorization code, refreshes tokens, and proxies the Trader and Market Data APIs. Schwab does not allow browser CORS, and the token endpoint requires the app secret.

Demo mode is the default. It loads a fake multi-account book so the buttons, filters, and confirms can be tried with no credentials.

Licensed under GPL-3.0. See [LICENSE](LICENSE).

## What you can cancel

Super God (all tickers in the selected accounts) and each ticker expose the same actions. The number on a button is how many orders that click would cancel **after filters**:

| Button | Included when any leg is |
| --- | --- |
| All | Any working order that passes the filters |
| Buys | `BUY`, `BUY_TO_COVER`, `BUY_TO_OPEN`, `BUY_TO_CLOSE` |
| Sells | `SELL`, `SELL_SHORT`, `SELL_SHORT_EXEMPT`, `SELL_TO_OPEN`, `SELL_TO_CLOSE` |
| BTO / BTC / STO / STC | That exact instruction |

`EXCHANGE` is only included by All, and only when the instruction filter allows it.

Filters are instruction chips (OR: an order matches if any leg is selected) plus optional min and max dollar value. With a bound set, unknown-value orders are excluded unless **Include unknown value** is checked. Hidden orders are not cancelled. **Show orders hidden by filters** lists them greyed out; their row cancel still works, the bulk buttons do not include them.

Account scope is separate from those filters. **All accounts** or one account, chosen in the header.

## Header toggles

Both switches sit in the top bar and are stored in `localStorage`.

| Toggle | Default | On / Full summary | Off / Corner toast |
| --- | --- | --- | --- |
| Confirm before cancel | On | Bulk buttons open a dialog that lists every order. Global **Cancel ALL** also requires a checkbox. A row is two clicks: **Cancel**, then **Confirm** within 5 seconds. | Every cancel button (global, per-ticker, and per-row) sends immediately. No dialog, no checkbox, and no second click. The switch turns red, an **Instant** tag appears, and a banner says cancels are immediate. |
| Results | Full summary | After the cancel, a modal lists every order as cancelled, failed, or uncertain. | A corner toast summarizes the run, for example `7 cancelled, 1 failed`. Failures stay listed until dismissed, with show/hide for the failed orders. The same toast is used for one order and for a bulk run. Successful toasts dismiss themselves after a few seconds. |

The two settings are independent. Confirm can be off while results stay on the full summary, and the other way around.

## Safety

Cancelling is not reversible.

- With confirm on, the dialog lists multi-leg and strategy orders that matched because one leg matched, and it names the other legs that will be cancelled with them.
- Uncertain means the DELETE timed out or Schwab returned a 5xx, so it is not retried. Refresh before trying that order again. Uncertain orders are counted in the toast as well as in the full summary.
- 401 responses are retried once after a token refresh. 429 responses wait and retry up to twice. Those responses mean Schwab did not accept the cancel.

## How orders are classified

Field names follow Schwab's Trader API — Accounts and Trading schema (`orderLegCollection`, `childOrderStrategies`, `orderStrategyType`, `cancelable`, `status`, `optionMultiplier`, `underlyingSymbol`).

**Working / cancelable.** Included: `WORKING`, `QUEUED`, `PENDING_ACTIVATION`, `ACCEPTED`, `NEW`, `PENDING_ACKNOWLEDGEMENT`, and the `AWAITING_*` statuses (`AWAITING_PARENT_ORDER`, `AWAITING_CONDITION`, `AWAITING_STOP_CONDITION`, `AWAITING_MANUAL_REVIEW`, `AWAITING_UR_OUT`, `AWAITING_RELEASE_TIME`). Excluded even if `cancelable` is true: `FILLED`, `CANCELED`, `REJECTED`, `EXPIRED`, `REPLACED`, `PENDING_CANCEL`, `PENDING_REPLACE`, `PENDING_RECALL`, `UNKNOWN`. `cancelable: false` also excludes a working status. If `cancelable` is omitted, the status list is used. The OpenAPI default for that field is false; live orders usually send the boolean, and dropping omitted-but-working orders would hide them.

**Multi-leg.** More than one leg, or a `complexOrderStrategyType` other than `NONE`, is labeled multi-leg. A side or instruction button matches if **any** leg matches. The DELETE is for the whole order.

**OCO and triggers.** If the parent is cancelable, one DELETE is sent for the parent order id. Descendant ids are not cancelled separately, even when Schwab also returns them at the top level. The parent matches a button when any leg in the parent or its children matches. If the parent is not cancelable (a filled trigger, or `cancelable: false`) and a child is still working, that child is cancelled on its own id.

**Dollar value**, absolute, rounded to cents, largest first. Unknown values sort last.

- Limit, stop-limit, and net debit/credit: remaining quantity × |price| × multiplier. `NET_ZERO` is $0.
- Stop and trailing stop without a limit: remaining quantity × stop price, marked estimated.
- `MARKET` and `MARKET_ON_CLOSE` ignore a stray price and use a quote mark (then last, then bid/ask midpoint). No quote means unknown.
- Single options and option spreads use `optionMultiplier` when Schwab sends it, otherwise 100, applied once to the package price.
- A mixed equity + option package (covered call, collar with stock) is **not** priced from the package limit. Each leg is marked from a quote, or the value stays unknown.
- An OCO shell with no legs of its own is the larger child value, and only when every child has a known value. One unknown child makes the OCO unknown, so a missing quote cannot hide a larger order.

**Tickers.** Equity uses `instrument.symbol`. Options use `underlyingSymbol`, otherwise the Schwab symbol (`ROOT` padded to 6 characters, `YYMMDD`, `C`/`P`, 8-digit strike). An order with two underlyings is listed under both. Totals on a ticker can overlap. The header total and global buttons count that order once.

## Configuration

One `.env` file at the repo root. Copy `.env.example` and fill it in. `.env` is gitignored. There is no separate frontend or backend env file: Vite and the API both read the root file, and Vite only exposes names that start with `VITE_` to the browser.

The API starts without Schwab credentials so demo mode works. On startup it prints the names of any live-login settings that are still blank. It refuses to start if a value that is present is invalid (a bad URL or a port out of range), and the message names that variable. Signing in lists the same missing names.

### Backend (never sent to the browser)

| Variable | Required for live login | Secret | Purpose |
| --- | --- | --- | --- |
| `SCHWAB_CLIENT_ID` | yes | yes | Schwab app key |
| `SCHWAB_CLIENT_SECRET` | yes | yes | Schwab app secret |
| `SCHWAB_CALLBACK_URL` | yes | no | HTTPS callback registered on the app. Must match exactly |
| `SCHWAB_AUTH_BASE_URL` | no | no | OAuth base, default `https://api.schwabapi.com/v1/oauth` |
| `SCHWAB_TRADER_BASE_URL` | no | no | Accounts and orders, default `https://api.schwabapi.com/trader/v1` |
| `SCHWAB_MARKET_DATA_BASE_URL` | no | no | Quotes, default `https://api.schwabapi.com/marketdata/v1` |
| `APP_ORIGIN` | no | no | Browser origin allowed to call the API and receive the OAuth redirect. Default `http://127.0.0.1:5173` |
| `HOST` | no | no | Bind address. Default `127.0.0.1` |
| `SERVER_PORT` | no | no | API port. Default `3001` |
| `SSL_CERT_PATH`, `SSL_KEY_PATH` | no | yes (the key) | PEM files. When both are set the API speaks HTTPS |
| `TOKEN_STORE_PATH` | no | the file is secret | Where tokens are written. Default `./data/tokens.json` |
| `SCHWAB_MAX_REQUESTS_PER_MINUTE` | no | no | Pacing ceiling, 1–120. Default `100` |
| `SCHWAB_MIN_INTERVAL_MS` | no | no | Minimum gap between Schwab calls. Default `600` |

### Frontend (`VITE_` only, no secrets)

| Variable | Required | Purpose |
| --- | --- | --- |
| `VITE_API_BASE_URL` | no | Backend origin for API calls. Empty means same-origin `/api` |
| `VITE_DEMO_MODE_DEFAULT` | no | `demo` (default) or `live` for a browser that has not chosen a mode yet |
| `VITE_API_PROXY` | no | Dev only. Where Vite forwards `/api`. Default `http://HOST:SERVER_PORT`. Not referenced from browser code |
| `VITE_DEV_SERVER_HOST` | no | Dev UI bind address. Default `127.0.0.1` |
| `VITE_DEV_SERVER_PORT` | no | Dev UI port. Default `5173` |

## Schwab app setup

1. Create an app at [developer.schwab.com](https://developer.schwab.com) and enable **Accounts and Trading** plus **Market Data**.
2. Register an **HTTPS** callback URL. Schwab allows `https://127.0.0.1`. The callback on this server is `/api/auth/callback`. The value must match `SCHWAB_CALLBACK_URL` exactly. There is a 255-character limit.
3. Wait until the app is Ready For Use. Copy the App Key and Secret into `.env` (see `.env.example`). Do not commit `.env`. Tokens are written to `TOKEN_STORE_PATH` (mode 0600), which stays out of git.
4. Order DELETE throttles are chosen at registration, from 0 to 120 requests per minute **per account**. Non-order calls are 120 per minute per app. Get-order calls are documented as unthrottled. This server still paces every outbound call. Defaults are 100 per minute and at least 600ms between calls (`SCHWAB_MAX_REQUESTS_PER_MINUTE`, `SCHWAB_MIN_INTERVAL_MS`). Cancels use a separate pacer per account hash. Lower the env values if you registered a lower order throttle.
5. Access tokens last 30 minutes and are refreshed about 90 seconds early. Refresh tokens last 7 days. When Schwab returns a different refresh token, the 7-day clock restarts; when it returns the same token, the original clock is kept. A banner warns during the last 24 hours. Password resets invalidate the refresh token.

### Local HTTPS callback

Schwab's sample authorize URL is `https://api.schwabapi.com/v1/oauth/authorize?client_id={key}&redirect_uri={callback}`. This app also sends `response_type=code` and a `state` value. The code is taken from the query string after Express decodes it (`%40` becomes `@`, which is what Schwab's token example shows).

Two ways to satisfy the HTTPS callback:

- **Tunnel (simplest).** Run the API on `http://127.0.0.1:3001` and point an HTTPS tunnel at it. Set `SCHWAB_CALLBACK_URL` to `https://<tunnel>/api/auth/callback` and `APP_ORIGIN` to the UI origin (`http://127.0.0.1:5173` in dev).
- **Loopback TLS.** Put a certificate and key in `certs/`, set `SSL_CERT_PATH` and `SSL_KEY_PATH`, and register `https://127.0.0.1:3001/api/auth/callback`. Trust the certificate in the browser. If the API itself is HTTPS, point Vite at it with `VITE_API_PROXY`.

The API binds to `127.0.0.1` by default. It is a single-user local proxy. Do not expose it without your own authentication in front.

The flow:

1. **Connect Schwab** opens `/api/auth/login`, which redirects to Schwab.
2. Schwab redirects to `/api/auth/callback?code&state`.
3. The server posts `grant_type=authorization_code` to `https://api.schwabapi.com/v1/oauth/token` with `Authorization: Basic base64(appKey:appSecret)`.
4. The browser is sent back to `APP_ORIGIN`.

Later calls:

- `GET /trader/v1/accounts/accountNumbers` for `hashValue`. Plain account numbers are masked to the last four before they reach the browser and are stripped off order payloads.
- `GET /trader/v1/accounts/{hashValue}/orders` with `fromEnteredTime`, `toEnteredTime`, and `maxResults=3000`.
- `DELETE /trader/v1/accounts/{hashValue}/orders/{orderId}` to cancel.
- `GET /marketdata/v1/quotes?symbols&fields=quote&indicative=false` only for symbols that still need a mark.

## Develop

```bash
cp .env.example .env   # optional for demo; required before Connect Schwab
npm install
npm run dev            # API from HOST:SERVER_PORT, UI from VITE_DEV_SERVER_PORT
```

Open the UI (http://127.0.0.1:5173 with the defaults). Demo mode does not need Schwab credentials. `npm run dev` still starts the API, which logs the names of any live settings that are blank and keeps serving.

```bash
npm test
npm run lint
npm run typecheck
npm run build
npm start              # production: API serves dist/ and the proxy
```

Node 20 or newer.

## Assumptions

These are the places the Schwab portal text and the captured Accounts and Trading OpenAPI spec do not fully specify runtime behavior. They are implemented as follows:

- The per-account order query is limited to **59 days**. The OpenAPI text says `fromEnteredTime` must be within 60 days. Some community clients report that this route allows up to a year. GTC orders entered earlier will not show up. A full page of 3000 orders raises a warning.
- `status` on the orders query accepts one status, so the app requests the window without a status filter and drops terminal orders locally.
- `response_type=code` is sent even though Schwab's sample authorize URL omits it.
- Cancelling an OCO or trigger **parent** is assumed to cancel its children. The app does not also DELETE the children.
- Option contract multiplier defaults to 100 when `optionMultiplier` is absent. That matches listed US equity options, not futures or mini options that send their own multiplier.
- Mixed-asset package prices are not converted with a single multiplier.
- Market-order value uses the quote mark and is labeled estimated. It is not a guaranteed fill price.
- Order ids are assumed to fit in a JavaScript safe integer.
- The order-write throttle is not readable from the API. The pacer defaults to 100/minute so a registered limit of 120 is not exceeded. A lower registered limit has to be copied into `.env`.
