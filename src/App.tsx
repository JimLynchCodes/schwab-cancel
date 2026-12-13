import { useCallback, useEffect, useMemo, useState } from "react";
import { cancelLiveOrder, fetchAuthStatus, fetchSnapshot, logoutLive, normalizeSnapshot, type AuthStatus, type LoadedBook, type Snapshot } from "./api";
import { demoBooks } from "./demoData";
import { formatMoney, orderKey } from "./format";
import {
  CANCEL_COUNT_KEYS,
  addCancelCount,
  countConfirmedCancels,
  readCancelCount,
  type CancelCountMode,
} from "../shared/cancelCount";
import { applyFilters, groupByUnderlying, selectForBulk, sumKnownValue } from "../shared/orders";
import {
  CONFIRM_STORAGE_KEY,
  RESULTS_STORAGE_KEY,
  cancelFlow,
  progressHeadline,
  readPreferences,
  summarizeResults,
  type ConfirmSetting,
  type ResultsSetting,
  type UiPreferences,
} from "../shared/preferences";
import { EMPTY_FILTERS, type BulkAction, type NormalizedOrder, type OrderFilters } from "../shared/types";
import { apiUrl, defaultAppMode } from "./publicConfig";
import { ActionButtons } from "./ui/ActionButtons";
import { ConfirmDialog, type CancelResultRow } from "./ui/ConfirmDialog";
import { CornerToast } from "./ui/CornerToast";
import { FilterBar } from "./ui/FilterBar";
import { TickerSection } from "./ui/TickerSection";

type Mode = "demo" | "live";

interface DialogState {
  intent: "confirm" | "report";
  scopeLabel: string;
  action: BulkAction;
  orders: NormalizedOrder[];
  requireAck: boolean;
}

interface CornerState {
  headline: string;
  running: boolean;
  failures: CancelResultRow[];
}

export function App() {
  const [mode, setMode] = useState<Mode>(() => readMode());
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [liveSnapshot, setLiveSnapshot] = useState<Snapshot | null>(null);
  const [liveBooks, setLiveBooks] = useState<LoadedBook[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [accountSelection, setAccountSelection] = useState<"all" | string[]>("all");
  const [instructions, setInstructions] = useState<string[]>([]);
  const [minRaw, setMinRaw] = useState("");
  const [maxRaw, setMaxRaw] = useState("");
  const [includeUnknownValue, setIncludeUnknownValue] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const [removed, setRemoved] = useState<Set<number>>(() => new Set());
  const [expanded, setExpanded] = useState<Set<string> | null>(null);
  const [armedKey, setArmedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [prefs, setPrefs] = useState<UiPreferences>(() => readPreferences(browserStorage()));
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [dialogProgress, setDialogProgress] = useState<{ done: number; total: number } | null>(null);
  const [dialogResults, setDialogResults] = useState<CancelResultRow[] | null>(null);
  const [corner, setCorner] = useState<CornerState | null>(null);
  const [savedCancels, setSavedCancels] = useState<Record<CancelCountMode, number>>(() => readSavedCancels());
  const [sessionCancels, setSessionCancels] = useState<Record<CancelCountMode, number>>({ demo: 0, live: 0 });

  const refreshLive = useCallback(async (signal?: AbortSignal) => {
    const status = await fetchAuthStatus(signal);
    setAuth(status);
    if (!status.authenticated) {
      setLiveSnapshot(null);
      setLiveBooks([]);
      return status;
    }
    const snapshot = await fetchSnapshot(signal);
    if (signal?.aborted) return status;
    setLiveSnapshot(snapshot);
    setLiveBooks(normalizeSnapshot(snapshot));
    setLoadError(null);
    return status;
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get("connected");
    const error = params.get("authError");
    if (connected === "1") setMode("live");
    if (error) setAuthError(error);
    if (connected || error) {
      params.delete("connected");
      params.delete("authError");
      const next = params.toString();
      window.history.replaceState({}, "", next ? `/?${next}` : "/");
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem("killswitch-mode", mode);
    } catch {
      // Private mode can reject storage. The in-memory mode still works.
    }
  }, [mode]);

  useEffect(() => {
    const controller = new AbortController();
    if (mode !== "live") {
      void fetchAuthStatus(controller.signal).then(setAuth).catch(() => setAuth(null));
      return () => controller.abort();
    }
    setLoading(true);
    setLoadError(null);
    void refreshLive(controller.signal)
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLoadError(error instanceof Error ? error.message : "Could not load Schwab orders");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [mode, refreshLive]);

  useEffect(() => {
    if (!armedKey) return;
    const timer = window.setTimeout(() => setArmedKey(null), 5000);
    return () => window.clearTimeout(timer);
  }, [armedKey]);

  useEffect(() => {
    try {
      localStorage.setItem(CONFIRM_STORAGE_KEY, prefs.confirmBeforeCancel);
      localStorage.setItem(RESULTS_STORAGE_KEY, prefs.results);
    } catch {
      // The in-memory toggles still work if storage is blocked.
    }
  }, [prefs]);

  useEffect(() => {
    try {
      localStorage.setItem(CANCEL_COUNT_KEYS.demo, String(savedCancels.demo));
      localStorage.setItem(CANCEL_COUNT_KEYS.live, String(savedCancels.live));
    } catch {
      // The numbers on screen still update if storage is blocked.
    }
  }, [savedCancels]);

  useEffect(() => {
    if (!corner || corner.running || corner.failures.length > 0) return;
    const timer = window.setTimeout(() => setCorner(null), 6000);
    return () => window.clearTimeout(timer);
  }, [corner]);

  const minParsed = parseMoney(minRaw);
  const maxParsed = parseMoney(maxRaw);
  const filtersBlocked = minParsed.invalid || maxParsed.invalid;
  const filters: OrderFilters = useMemo(
    () => ({
      instructions,
      minValue: minParsed.invalid ? null : minParsed.value,
      maxValue: maxParsed.invalid ? null : maxParsed.value,
      includeUnknownValue,
    }),
    [instructions, includeUnknownValue, minParsed.invalid, minParsed.value, maxParsed.invalid, maxParsed.value],
  );

  const books = useMemo(() => (mode === "demo" ? demoBooks(removed) : liveBooks), [mode, removed, liveBooks]);
  const accounts = useMemo(() => books.map((book) => book.account), [books]);
  const visibleBooks = useMemo(() => {
    if (accountSelection === "all") return books;
    const chosen = new Set(accountSelection);
    return books.filter((book) => chosen.has(book.account.hashValue));
  }, [accountSelection, books]);
  const scoped = useMemo(() => visibleBooks.flatMap((book) => book.orders), [visibleBooks]);
  const sections = useMemo(
    () => visibleBooks.map((book) => ({ ...book, groups: groupByUnderlying(book.orders) })),
    [visibleBooks],
  );
  const totals = sumKnownValue(scoped);
  const shown = filtersBlocked ? scoped.length : applyFilters(scoped, filters).length;
  const hiddenCount = scoped.length - shown;
  const accountScopeLabel =
    accountSelection === "all"
      ? "All accounts"
      : visibleBooks.map((book) => book.account.label).join(", ") || "Accounts";

  function tickerKey(accountHash: string, symbol: string): string {
    return `${accountHash}:${symbol}`;
  }

  function openSet(): Set<string> {
    if (expanded) return expanded;
    const first = sections[0];
    const symbol = first?.groups[0]?.symbol;
    return new Set(first && symbol ? [tickerKey(first.account.hashValue, symbol)] : []);
  }

  function toggleAccount(hash: string) {
    setAccountSelection((current) => {
      if (current === "all") return [hash];
      const next = current.includes(hash) ? current.filter((item) => item !== hash) : [...current, hash];
      return next.length === 0 ? "all" : next;
    });
    setExpanded(null);
  }

  function ask(action: BulkAction, ticker?: string, accountHash?: string) {
    if (filtersBlocked || busy) return;
    const pool = accountHash ? scoped.filter((order) => order.accountHash === accountHash) : scoped;
    const selected = selectForBulk(pool, action, filters, ticker);
    if (selected.length === 0) return;
    const accountLabel = accountHash
      ? (accounts.find((account) => account.hashValue === accountHash)?.label ?? "Account")
      : accountScopeLabel;
    const scopeLabel = ticker ? `${accountLabel} · ${ticker}` : `${accountLabel} · all tickers`;
    const flow = cancelFlow(prefs, !ticker && action === "ALL" ? "global-all" : "scoped");
    if (flow.confirm) {
      setDialogResults(null);
      setDialogProgress(null);
      setDialog({
        intent: "confirm",
        scopeLabel,
        action,
        orders: selected,
        requireAck: flow.requireAck,
      });
      return;
    }
    void runCancels(selected, scopeLabel, action);
  }

  async function runCancels(orders: NormalizedOrder[], scopeLabel: string, action: BulkAction) {
    const surface = prefs.results;
    const tallyMode: CancelCountMode = mode === "demo" ? "demo" : "live";
    setBusy(true);
    setCorner(null);
    if (surface === "toast") {
      setDialog(null);
      setDialogResults(null);
      setDialogProgress(null);
      setCorner({ headline: progressHeadline(0, orders.length), running: true, failures: [] });
    } else {
      setDialog((current) =>
        current?.intent === "confirm" ? current : { intent: "report", scopeLabel, action, orders, requireAck: false },
      );
      setDialogResults(null);
      setDialogProgress({ done: 0, total: orders.length });
    }
    const collected: CancelResultRow[] = [];
    try {
      for (let index = 0; index < orders.length; index += 1) {
        const order = orders[index];
        if (!order) continue;
        if (surface === "toast") {
          setCorner({ headline: progressHeadline(index, orders.length), running: true, failures: [] });
        } else {
          setDialogProgress({ done: index, total: orders.length });
        }
        if (mode === "demo") {
          setRemoved((prev) => {
            const next = new Set(prev);
            next.add(order.orderId);
            return next;
          });
          collected.push({
            orderId: order.orderId,
            accountLabel: order.accountLabel,
            description: order.description,
            ok: true,
            uncertain: false,
            message: "Cancelled in the demo book",
          });
          await delay(90);
        } else {
          const outcome = await cancelLiveOrder(order.accountHash, order.orderId);
          collected.push({
            orderId: order.orderId,
            accountLabel: order.accountLabel,
            description: order.description,
            ok: outcome.ok,
            uncertain: outcome.uncertain,
            message: outcome.message,
          });
        }
      }
      if (mode === "live") await refreshLive();
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Cancel run stopped early");
    } finally {
      const counts = summarizeResults(collected);
      const confirmed = countConfirmedCancels(collected);
      if (confirmed > 0) {
        setSavedCancels((current) => ({
          ...current,
          [tallyMode]: addCancelCount(current[tallyMode], confirmed),
        }));
        setSessionCancels((current) => ({
          ...current,
          [tallyMode]: addCancelCount(current[tallyMode], confirmed),
        }));
      }
      const failures = collected.filter((row) => !row.ok);
      if (surface === "toast") {
        setDialog(null);
        setDialogResults(null);
        setDialogProgress(null);
        setCorner({ headline: counts.headline, running: false, failures });
      } else {
        setDialogResults(collected);
        setDialogProgress(null);
      }
      setBusy(false);
    }
  }

  async function quickCancel(order: NormalizedOrder) {
    const flow = cancelFlow(prefs, "row");
    const key = orderKey(order);
    if (flow.armRow) {
      if (armedKey !== key) {
        setArmedKey(key);
        return;
      }
      setArmedKey(null);
    }
    if (busy) return;
    await runCancels([order], `${order.accountLabel} · #${order.orderId}`, "ALL");
  }

  function setConfirm(confirmBeforeCancel: ConfirmSetting) {
    setPrefs((current) => ({ ...current, confirmBeforeCancel }));
    if (confirmBeforeCancel === "off") setArmedKey(null);
  }

  function setResultsMode(results: ResultsSetting) {
    setPrefs((current) => ({ ...current, results }));
  }

  const warnings = liveSnapshot?.warnings ?? [];

  return (
    <div className={prefs.confirmBeforeCancel === "on" ? "page" : "page instant-mode"}>
      <header className="top">
        <div className="brand">
          <h1>Schwab Cancel</h1>
          <p className="tagline">—FINALLY— a fast and easy way to cancel your working orders in your Schwab brokerage account.</p>
          <p className="disclaimer">(open source software, not affiliated with Schwab, use at your own risk)</p>
        </div>
        <div className="desk-meta">
          <div className="cancel-tally" aria-live="polite">
            <span className="pref-label">Total orders cancelled</span>
            <strong>{savedCancels[mode === "demo" ? "demo" : "live"].toLocaleString("en-US")}</strong>
            <span className="tally-note">
              {mode === "demo" ? "demo book" : "Schwab"}
              {" · "}
              {sessionCancels[mode === "demo" ? "demo" : "live"].toLocaleString("en-US")} this session
            </span>
            <button
              type="button"
              className="text-button"
              onClick={() => {
                const which = mode === "demo" ? "demo" : "live";
                const label = which === "demo" ? "demo" : "Schwab";
                if (!window.confirm(`Reset the saved ${label} cancel count to zero? This session's count stays.`)) return;
                setSavedCancels((current) => ({ ...current, [which]: 0 }));
              }}
            >
              Reset
            </button>
          </div>
          <div className="top-controls">
            <div className="mode" role="group" aria-label="Data source">
              <button type="button" className={mode === "demo" ? "on" : ""} onClick={() => setMode("demo")}>
                Demo
              </button>
              <button type="button" className={mode === "live" ? "on" : ""} onClick={() => setMode("live")}>
                Schwab
              </button>
            </div>
            {mode === "demo" ? (
              <button type="button" className="text-button" onClick={() => setRemoved(new Set())}>
                Reset demo book
              </button>
            ) : auth?.authenticated ? (
              <>
                <button
                  type="button"
                  className="text-button"
                  disabled={loading || busy}
                  onClick={() => {
                    setLoading(true);
                    void refreshLive()
                      .catch((error: unknown) => setLoadError(error instanceof Error ? error.message : "Refresh failed"))
                      .finally(() => setLoading(false));
                  }}
                >
                  Refresh
                </button>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    void logoutLive().then(() => {
                      setAuth((current) => (current ? { ...current, authenticated: false } : current));
                      setLiveBooks([]);
                      setLiveSnapshot(null);
                    });
                  }}
                >
                  Sign out
                </button>
              </>
            ) : (
              <a className="connect" href={apiUrl("/api/auth/login")}>
                Connect Schwab
              </a>
            )}
          </div>
          <div className="pref-bar">
            <div className={prefs.confirmBeforeCancel === "on" ? "pref" : "pref instant"}>
              <span className="pref-label" id="confirm-label">
                Confirm before cancel
              </span>
              <div className="mode" role="group" aria-labelledby="confirm-label">
                <button
                  type="button"
                  className={prefs.confirmBeforeCancel === "on" ? "on" : ""}
                  aria-pressed={prefs.confirmBeforeCancel === "on"}
                  onClick={() => setConfirm("on")}
                >
                  On
                </button>
                <button
                  type="button"
                  className={prefs.confirmBeforeCancel === "off" ? "on" : ""}
                  aria-pressed={prefs.confirmBeforeCancel === "off"}
                  onClick={() => setConfirm("off")}
                >
                  Off
                </button>
              </div>
              {prefs.confirmBeforeCancel === "off" ? <span className="instant-tag">Instant</span> : null}
            </div>
            <div className="pref">
              <span className="pref-label" id="results-label">
                Results
              </span>
              <div className="mode" role="group" aria-labelledby="results-label">
                <button
                  type="button"
                  className={prefs.results === "summary" ? "on" : ""}
                  aria-pressed={prefs.results === "summary"}
                  onClick={() => setResultsMode("summary")}
                >
                  Full summary
                </button>
                <button
                  type="button"
                  className={prefs.results === "toast" ? "on" : ""}
                  aria-pressed={prefs.results === "toast"}
                  onClick={() => setResultsMode("toast")}
                >
                  Corner toast
                </button>
              </div>
            </div>
          </div>
        </div>
      </header>

      <div className="account-filter" role="group" aria-label="Accounts">
        <span className="pref-label">Accounts</span>
        <button
          type="button"
          className={accountSelection === "all" ? "chip on" : "chip"}
          aria-pressed={accountSelection === "all"}
          onClick={() => {
            setAccountSelection("all");
            setExpanded(null);
          }}
        >
          All
        </button>
        {accounts.map((account) => {
          const on = accountSelection !== "all" && accountSelection.includes(account.hashValue);
          return (
            <button
              key={account.hashValue}
              type="button"
              className={on ? "chip on" : "chip"}
              aria-pressed={on}
              onClick={() => toggleAccount(account.hashValue)}
            >
              {account.label}
            </button>
          );
        })}
      </div>

      {mode === "demo" ? (
        <p className="banner demo">
          Demo mode. These orders are fake. Cancels change this browser only and are not sent to Schwab. The book
          includes filled, canceled, rejected, and expired orders so you can see they do not appear.
        </p>
      ) : (
        <p className="banner live">
          Live mode. Cancels are sent to Schwab and cannot be undone. Deletes are paced to stay under the app order
          throttle (default 100/minute per account).
        </p>
      )}
      {prefs.confirmBeforeCancel === "off" ? (
        <p className="banner instant">Confirm is off. Every cancel button sends immediately, with no dialog and no second click.</p>
      ) : null}
      {authError ? <p className="banner bad">{authError}</p> : null}
      <SignInCheck />
      {loadError ? <p className="banner bad">{loadError}</p> : null}
      {warnings.map((warning) => (
        <p key={warning} className="banner warn">
          {warning}
        </p>
      ))}
      <section className="stats">
        <div>
          <span>Working orders</span>
          <strong>{scoped.length}</strong>
        </div>
        <div>
          <span>Matching filters</span>
          <strong>{filtersBlocked ? "—" : shown}</strong>
        </div>
        <div>
          <span>Known value</span>
          <strong>{formatMoney(totals.total)}</strong>
        </div>
        <div>
          <span>Unknown value</span>
          <strong>{totals.unknown}</strong>
        </div>
      </section>

      <FilterBar
        instructions={instructions}
        minRaw={minRaw}
        maxRaw={maxRaw}
        minInvalid={minParsed.invalid}
        maxInvalid={maxParsed.invalid}
        includeUnknownValue={includeUnknownValue}
        showHidden={showHidden}
        hiddenCount={hiddenCount}
        onToggleInstruction={(instruction) =>
          setInstructions((current) =>
            current.includes(instruction) ? current.filter((item) => item !== instruction) : [...current, instruction],
          )
        }
        onMin={setMinRaw}
        onMax={setMaxRaw}
        onIncludeUnknown={setIncludeUnknownValue}
        onShowHidden={setShowHidden}
        onClear={() => {
          setInstructions([]);
          setMinRaw("");
          setMaxRaw("");
          setIncludeUnknownValue(false);
          setShowHidden(false);
        }}
      />

      <section className="panel super" id="super-god">
        <div className="panel-head">
          <div>
            <p className="kicker">Super God</p>
            <h2>All tickers in this account scope</h2>
          </div>
          <p className="scope">
            {accountScopeLabel}
            {filtersBlocked ? " · bulk paused" : ` · ${shown} orders match`}
          </p>
        </div>
        <ActionButtons
          orders={scoped}
          filters={filtersBlocked ? { ...EMPTY_FILTERS, minValue: 1, maxValue: 0 } : filters}
          filtersBlocked={filtersBlocked}
          busy={busy || (mode === "live" && !auth?.authenticated)}
          label="Cancel across all tickers"
          onAction={(action) => ask(action)}
        />
        <p className="hint">
          Counts follow the filters.{" "}
          {prefs.confirmBeforeCancel === "on"
            ? "Cancel ALL on this row asks for an extra confirmation because it covers every matching order in view."
            : "Confirm is off, so these buttons cancel immediately."}{" "}
          Each account below has the same seven actions, then the same buttons again per ticker in that account. A ticker button cancels only that account.
        </p>
      </section>

      {mode === "live" && !auth?.authenticated && !loading ? (
        <section className="panel empty-state">
          <h2>Connect a Schwab account</h2>
          <p>
            The server holds the app secret and the OAuth tokens. This page never sees them. Use demo mode to try the
            buttons first.
          </p>
          <a className="connect" href={apiUrl("/api/auth/login")}>
            Connect Schwab
          </a>
          {auth && !auth.configured ? (
            <p className="hint">
              {auth.missing && auth.missing.length > 0
                ? `Live login needs ${auth.missing.join(", ")}.`
                : "Schwab app credentials are not configured on the server."}
            </p>
          ) : null}
        </section>
      ) : null}

      {loading ? <p className="hint loading">Loading working orders…</p> : null}

      <section className="accounts" aria-label="Orders by account">
        {sections.length === 0 && !loading ? (
          <p className="empty-state">No accounts in this view.</p>
        ) : (
          sections.map((section) => (
            <section key={section.account.hashValue} className="account-block panel">
              <header className="account-head">
                <div>
                  <p className="kicker">Account</p>
                  <h2>{section.account.label}</h2>
                  <p className="scope">
                    {[section.account.nickname, section.account.type].filter(Boolean).join(" · ") || "Linked Schwab account"}
                    {` · ${section.orders.length} ${section.orders.length === 1 ? "order" : "orders"}`}
                  </p>
                </div>
              </header>
              {section.error ? <p className="banner bad">{section.error}</p> : null}
              <ActionButtons
                orders={filtersBlocked ? [] : applyFilters(section.orders, filters)}
                filters={filtersBlocked ? { ...EMPTY_FILTERS, minValue: 1, maxValue: 0 } : filters}
                filtersBlocked={filtersBlocked || section.error != null}
                busy={busy || (mode === "live" && !auth?.authenticated)}
                label={`Cancel in ${section.account.label}`}
                onAction={(action) => ask(action, undefined, section.account.hashValue)}
              />
              {section.groups.length === 0 && !section.error ? (
                <p className="empty-row">No cancelable orders in this account.</p>
              ) : (
                section.groups.map((group) => {
                  const key = tickerKey(section.account.hashValue, group.symbol);
                  return (
                    <TickerSection
                      key={key}
                      group={group}
                      filters={filters}
                      filtersBlocked={filtersBlocked}
                      showHidden={showHidden}
                      expanded={openSet().has(key)}
                      busy={busy}
                      armCancels={cancelFlow(prefs, "row").armRow}
                      armedKey={armedKey}
                      onToggle={() => {
                        setExpanded(() => {
                          const next = new Set(openSet());
                          if (next.has(key)) next.delete(key);
                          else next.add(key);
                          return next;
                        });
                      }}
                      onAction={(action) => ask(action, group.symbol, section.account.hashValue)}
                      onQuickCancel={(order) => void quickCancel(order)}
                    />
                  );
                })
              )}
            </section>
          ))
        )}
      </section>

      <details className="notes">
        <summary>How an order gets on a button</summary>
        <ul>
          <li>Orders are loaded for every linked account, grouped under that account. Filled, canceled, rejected, expired, replaced, and orders already pending cancel are omitted. Replace and recall orders stay listed. An explicit Schwab <code>cancelable: false</code> is also omitted. Good-till-cancel orders are requested back one year.</li>
          <li>Buy includes BUY, BUY_TO_COVER, BUY_TO_OPEN, and BUY_TO_CLOSE. Sell includes SELL, SELL_SHORT, SELL_SHORT_EXEMPT, SELL_TO_OPEN, and SELL_TO_CLOSE. EXCHANGE is only on All.</li>
          <li>Buy to open, buy to close, sell to open, and sell to close follow the leg, not only an option instruction. OPENING or CLOSING plus BUY or SELL decides those. SELL_SHORT and SELL_SHORT_EXEMPT are sell to open. BUY_TO_COVER is buy to close. A plain BUY or SELL marked AUTOMATIC, UNKNOWN, or with no effect uses current positions when they loaded: buying a short is buy to close, buying flat or long is buy to open, selling a long is sell to close, and selling flat or short is sell to open. If positions did not load, that leg stays unknown open/close and those four buttons skip it.</li>
          <li>Multi-leg orders match when any leg matches. The cancel is for the whole order.</li>
          <li>OCO and trigger parents are one cancel. Child order ids are not cancelled separately. A child becomes its own row only after the parent is no longer cancelable.</li>
          <li>A trailing stop shows its offset and unit: dollars, percent, or ticks, plus the price it follows. A trailing stop limit also shows the limit offset. Each child row includes that child's own type and price. Fields Schwab did not send are left off the line.</li>
          <li>Dollar value is remaining quantity × price × multiplier. Options use <code>optionMultiplier</code> or 100. Market orders use a quote mark when one exists; otherwise the value is unknown and sorts last. Mixed stock-and-option packages are priced from leg quotes, not the package limit.</li>
          <li>OCO value is the larger child when every child has a known value.</li>
        </ul>
      </details>

      {dialog ? (
        <ConfirmDialog
          scopeLabel={dialog.scopeLabel}
          action={dialog.action}
          orders={dialog.orders}
          requireAck={dialog.requireAck}
          intent={dialog.intent}
          busy={busy}
          progress={dialogProgress}
          results={dialogResults}
          onDismiss={() => {
            if (busy) return;
            setDialog(null);
            setDialogResults(null);
            setDialogProgress(null);
          }}
          onConfirm={() => {
            if (!dialog || busy) return;
            void runCancels(dialog.orders, dialog.scopeLabel, dialog.action);
          }}
        />
      ) : null}
      {corner ? (
        <CornerToast
          headline={corner.headline}
          running={corner.running}
          failures={corner.failures}
          onDismiss={() => setCorner(null)}
        />
      ) : null}
    </div>
  );
}

interface SignInCheckInfo {
  redirectUri: string;
  authorizeUrlMasked: string | null;
  httpsEnabled: boolean;
  appOrigin: string;
  hints: string[];
}

function SignInCheck() {
  const [info, setInfo] = useState<SignInCheckInfo | null>(null);
  useEffect(() => {
    void fetch(apiUrl("/api/auth/debug"))
      .then((response) => (response.ok ? (response.json() as Promise<SignInCheckInfo>) : null))
      .then((body) => setInfo(body))
      .catch(() => setInfo(null));
  }, []);
  if (!info) return null;
  return (
    <details className="notes">
      <summary>Schwab sign-in check</summary>
      <p>
        Callback URL this app sends: <code>{info.redirectUri || "(not set)"}</code>
      </p>
      <p>API HTTPS: {info.httpsEnabled ? "on, certificate file loaded" : "off"}</p>
      <p>
        After login you return to: <code>{info.appOrigin}</code>
      </p>
      {info.authorizeUrlMasked ? (
        <p>
          Authorize URL: <code>{info.authorizeUrlMasked}</code>
        </p>
      ) : null}
      <ul>
        {info.hints.map((hint) => (
          <li key={hint}>{hint}</li>
        ))}
      </ul>
    </details>
  );
}

function parseMoney(raw: string): { value: number | null; invalid: boolean } {
  const trimmed = raw.trim();
  if (trimmed === "") return { value: null, invalid: false };
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0) return { value: null, invalid: true };
  return { value, invalid: false };
}

function readSavedCancels(): Record<CancelCountMode, number> {
  try {
    return {
      demo: readCancelCount(localStorage.getItem(CANCEL_COUNT_KEYS.demo)),
      live: readCancelCount(localStorage.getItem(CANCEL_COUNT_KEYS.live)),
    };
  } catch {
    return { demo: 0, live: 0 };
  }
}

function browserStorage(): { getItem(key: string): string | null } {
  try {
    return window.localStorage;
  } catch {
    return { getItem: () => null };
  }
}

function readMode(): Mode {
  try {
    const saved = localStorage.getItem("killswitch-mode");
    if (saved === "live" || saved === "demo") return saved;
  } catch {
    // Storage can be blocked. Fall through to the env default.
  }
  return defaultAppMode();
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
