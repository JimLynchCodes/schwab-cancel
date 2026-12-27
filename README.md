# Schwab Cancel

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
| BTO / BTC / STO / STC | The leg's open/close classification. An option instruction counts as itself. Equity `BUY` or `SELL` with `positionEffect` `OPENING` or `CLOSING` uses that effect. `SELL_SHORT` and `SELL_SHORT_EXEMPT` are sell to open. `BUY_TO_COVER` is buy to close. A plain `BUY` or `SELL` with `AUTOMATIC`, `UNKNOWN`, or no effect uses current positions when they loaded. Buying a short quantity is buy to close; buying flat or long is buy to open; selling a long quantity is sell to close; selling flat or short is sell to open. If positions did not load, that leg is unknown and these four buttons skip it. |

`EXCHANGE` is only included by All, and only when the instruction filter allows it.

Filters are instruction chips (OR: an order matches if any leg is selected). The four open/close chips use the same classification as those buttons. The other chips match the raw instruction. Optional min and max dollar value follow. With a bound set, unknown-value orders are excluded unless **Include unknown value** is checked. Hidden orders are not cancelled. **Show orders hidden by filters** lists them greyed out; their row cancel still works, the bulk buttons do not include them.

Account scope is separate from those filters. **All** shows every linked account. Click one or more account chips to limit the view. Each account is its own section, with its masked number, type or nickname when Schwab sends them, its own seven buttons, and its tickers underneath. The Super God buttons still cover every account in the current view. A failed account stays on screen with its error and does not hide the others.

Live orders are requested for every account on the token, one working status at a time, back 364 days. Filled, canceled, and expired history is not downloaded. If Schwab rejects that long span, that status is loaded again in 59-day chunks. A status or chunk that times out does not drop orders already loaded for the account. Good-till-cancel orders entered months ago stay in the list when they are still cancelable.

## Header toggles

Both switches sit in the top bar and are stored in `localStorage`.

| Toggle | Default | On / Full summary | Off / Corner toast |
| --- | --- | --- | --- |
| Confirm before cancel | On | Bulk buttons open a dialog that lists every order. Global **Cancel ALL** also requires a checkbox. A row is two clicks: **Cancel**, then **Confirm** within 5 seconds. | Every cancel button (global, per-ticker, and per-row) sends immediately. No dialog, no checkbox, and no second click. The switch turns red, an **Instant** tag appears, and a banner says cancels are immediate. |
| Results | Full summary | After the cancel, a modal lists every order as cancelled, failed, or uncertain. | A corner toast summarizes the run, for example `7 cancelled, 1 failed`. Failures stay listed until dismissed, with show/hide for the failed orders. The same toast is used for one order and for a bulk run. Successful toasts dismiss themselves after a few seconds. |

The two settings are independent. Confirm can be off while results stay on the full summary, and the other way around.

The header shows **Total orders cancelled**. Demo cancels and Schwab cancels are stored separately in the browser, so practicing in demo mode does not increase the Schwab total. Only cancels the app recorded as successful are counted. Failed and uncertain cancels are not. The smaller number next to it is this visit only and resets when you reload. **Reset** clears the saved total for the mode you are in, after you confirm, and leaves the session number alone.

## Safety

Cancelling is not reversible.

- With confirm on, the dialog lists multi-leg and strategy orders that matched because one leg matched, and it names the other legs that will be cancelled with them.
- Uncertain means the DELETE timed out or Schwab returned a 5xx, so it is not retried. Refresh before trying that order again. Uncertain orders are counted in the toast as well as in the full summary.
- 401 responses are retried once after a token refresh. 429 responses wait and retry up to twice. Those responses mean Schwab did not accept the cancel.

## How orders are classified

Field names follow Schwab's Trader API — Accounts and Trading schema (`orderLegCollection`, `childOrderStrategies`, `orderStrategyType`, `cancelable`, `status`, `optionMultiplier`, `underlyingSymbol`).

**Working / cancelable.** Included: `WORKING`, `QUEUED`, `PENDING_ACTIVATION`, `ACCEPTED`, `NEW`, `PENDING_ACKNOWLEDGEMENT`, and the `AWAITING_*` statuses (`AWAITING_PARENT_ORDER`, `AWAITING_CONDITION`, `AWAITING_STOP_CONDITION`, `AWAITING_MANUAL_REVIEW`, `AWAITING_UR_OUT`, `AWAITING_RELEASE_TIME`). Excluded even if `cancelable` is true: `FILLED`, `CANCELED`, `REJECTED`, `EXPIRED`, `REPLACED`, `PENDING_CANCEL`, `PENDING_REPLACE`, `PENDING_RECALL`, `UNKNOWN`. `cancelable: false` also excludes a working status. If `cancelable` is omitted, the status list is used. The OpenAPI default for that field is false; live orders usually send the boolean, and dropping omitted-but-working orders would hide them.

**Open and close.** Schwab equity legs use `BUY`, `SELL`, `SELL_SHORT`, and `BUY_TO_COVER`. Option legs use `BUY_TO_OPEN`, `BUY_TO_CLOSE`, `SELL_TO_OPEN`, and `SELL_TO_CLOSE`. Each leg also has `positionEffect` (`OPENING`, `CLOSING`, `AUTOMATIC`, `UNKNOWN`). The four open/close buttons classify a leg in that order: option instruction, then `OPENING` or `CLOSING` with `BUY` or `SELL`, then short-sale and buy-to-cover, then positions from `GET /accounts/{hash}?fields=positions` when that request succeeded. A missing symbol in a loaded book is flat. A failed or missing positions response does not guess. The order row shows **Unknown open/close** for a buy or sell that stayed unclassified.

**Trailing stops.** `TRAILING_STOP` and `TRAILING_STOP_LIMIT`, including each nested child, show the offset and its unit (`stopPriceLinkType`: dollars, percent, or ticks), the price it follows (`stopPriceLinkBasis`), and `stopPrice` or `activationPrice` when Schwab sends them. A trailing stop limit also shows `priceOffset`. A child row includes that child's own order type and limit or stop price. Missing fields are left off the line.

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

## Setup

Do these steps in order. One thing at a time.

### 1. Install Node

You need Node 20 or newer. Check:

```bash
node -v
```

You should see `v20` or higher. If not, install it from [nodejs.org](https://nodejs.org).

### 2. Get the code and install packages

```bash
git clone https://github.com/JimLynchCodes/schwab-cancel.git
cd schwab-cancel
npm install
```

`npm install` downloads the libraries the app needs. Wait until it finishes with no red errors.

### 3. Try demo mode first

Demo mode is a fake order book. It does not talk to Schwab.

```bash
npm run dev
```

You should see two processes start: an API and a web page. Open this address in the browser:

http://127.0.0.1:5173

Use `127.0.0.1`, not `localhost`. You should see **Schwab Cancel** and a line that says the orders are fake. Click around. Nothing is sent to Schwab.

Stop the app with Ctrl+C when you are done looking.

### 4. Create the Schwab app

1. Go to [developer.schwab.com](https://developer.schwab.com) and create an app.
2. Turn on **Accounts and Trading Production** and **Market Data Production**.
3. In the callback URL box, paste this exactly, with no extra slash at the end:

```text
https://127.0.0.1:3001/api/auth/callback
```

A callback URL is the address Schwab sends your browser to after you approve the login.

4. When it asks for an order limit, pick a number up to 120. This app sends at most 100 cancel requests a minute unless you change that in `.env`.
5. Wait until the app status says **Ready For Use**.

**App status must be Ready For Use. Modification Pending means Schwab will loop you back to its login page.** Schwab applies callback changes after the market closes. Until the status is Ready For Use, clicking Done on Schwab's screens returns you to Schwab's login (`login-one-step`) and this app never hears about it.

Copy the App Key and the Secret. You will paste them in the next steps. Do not commit them to git.

### 5. Make a local HTTPS certificate

Schwab only calls back to an `https://` address. These commands make a certificate your Mac will trust. Run them in the project folder:

```bash
brew install mkcert
mkcert -install
mkdir -p certs
mkcert -cert-file certs/cert.pem -key-file certs/key.pem 127.0.0.1 localhost
```

You should see mkcert say the certificate and key were created. The `certs/` folder is gitignored.

### 6. Fill in .env

```bash
cp .env.example .env
```

Open `.env` and set these. Paste your real key and secret. Leave the other lines as they are.

```bash
SCHWAB_CLIENT_ID=your-app-key
SCHWAB_CLIENT_SECRET=your-app-secret
SCHWAB_CALLBACK_URL=https://127.0.0.1:3001/api/auth/callback
SSL_CERT_PATH=certs/cert.pem
SSL_KEY_PATH=certs/key.pem
VITE_API_PROXY=https://127.0.0.1:3001
APP_ORIGIN=http://127.0.0.1:5173
```

`SCHWAB_CALLBACK_URL` must be the same characters you typed into the Schwab website.

### 7. Start the app again

```bash
npm run dev
```

In the terminal you should see:

- `API listening on https://127.0.0.1:3001`
- a line that starts with `Schwab authorize URL` and shows the callback address

### 8. Open the page and connect

Open http://127.0.0.1:5173

Click **Schwab**, then **Connect Schwab**. Log in on Schwab's site and click Done.

You should come back to http://127.0.0.1:5173 with a message that you are connected. Switch to the Schwab tab in the app. Your working orders should load.

The page **Schwab sign-in check** shows the callback address being sent, whether HTTPS is on, and the address you will return to.

## If login loops

App status must be **Ready For Use**. **Modification Pending** means Schwab will loop you back to its login page. Wait until the status changes. That usually happens after market hours, the day you edit the callback.

Also check on the Schwab developer site:

- The callback box is exactly `https://127.0.0.1:3001/api/auth/callback` (https, `127.0.0.1`, port 3001, that path, no extra slash).
- Both Accounts and Trading Production and Market Data Production are enabled.
- You opened http://127.0.0.1:5173 and not http://localhost:5173.

If Schwab does send the browser back and the page shows an error, that text is Schwab's message. The API terminal also prints the callback it is using. Compare it to the portal one character at a time.

## Settings

`.env` stays on your machine. `.env.example` is the list of names. Only names that start with `VITE_` are visible to the web page. The app secret is not one of them.

| Name | Needed to connect | What it is |
| --- | --- | --- |
| `SCHWAB_CLIENT_ID` | yes | App key. Secret |
| `SCHWAB_CLIENT_SECRET` | yes | App secret |
| `SCHWAB_CALLBACK_URL` | yes | Must match the portal, and must be https |
| `SSL_CERT_PATH`, `SSL_KEY_PATH` | yes, for the local certificate | The two files mkcert wrote |
| `VITE_API_PROXY` | yes, after the certificate step | `https://127.0.0.1:3001` |
| `APP_ORIGIN` | no | Where the browser returns after login. Default `http://127.0.0.1:5173` |
| `SCHWAB_AUTH_BASE_URL` | no | Schwab login host. Leave the default |
| `SCHWAB_TRADER_BASE_URL` | no | Schwab orders host. Leave the default |
| `SCHWAB_MARKET_DATA_BASE_URL` | no | Schwab quotes host. Leave the default |
| `HOST`, `SERVER_PORT` | no | Where the API listens. Default `127.0.0.1` and `3001` |
| `TOKEN_STORE_PATH` | no | Where the login token is saved. Default `./data/tokens.json` |
| `SCHWAB_MAX_REQUESTS_PER_MINUTE`, `SCHWAB_MIN_INTERVAL_MS` | no | How fast cancels are sent. Defaults `100` and `600` |
| `VITE_API_BASE_URL` | no | Leave empty. The page then calls `/api` on the same address |
| `VITE_DEMO_MODE_DEFAULT` | no | `demo` or `live` the first time you open the page |
| `VITE_DEV_SERVER_HOST`, `VITE_DEV_SERVER_PORT` | no | The web page address. Default `127.0.0.1` and `5173` |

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
