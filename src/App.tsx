import { useCallback, useEffect, useMemo, useState } from "react";
import { cancelLiveOrder, fetchAuthStatus, fetchSnapshot, logoutLive, normalizeSnapshot, type AuthStatus, type Snapshot } from "./api";
import { demoAccounts, demoWorkingOrders } from "./demoData";
import { formatMoney, orderKey } from "./format";
import { applyFilters, groupByUnderlying, selectForBulk, sumKnownValue } from "../shared/orders";
import { EMPTY_FILTERS, type BulkAction, type NormalizedOrder, type OrderFilters } from "../shared/types";
import { ActionButtons } from "./ui/ActionButtons";
import { ConfirmDialog, type CancelResultRow } from "./ui/ConfirmDialog";
import { FilterBar } from "./ui/FilterBar";
import { TickerSection } from "./ui/TickerSection";

type Mode = "demo" | "live";

interface PendingBulk {
  scopeLabel: string;
  action: BulkAction;
  orders: NormalizedOrder[];
  requireAck: boolean;
}

export function App() {
  const [mode, setMode] = useState<Mode>(() => readMode());
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [liveSnapshot, setLiveSnapshot] = useState<Snapshot | null>(null);
  const [liveOrders, setLiveOrders] = useState<NormalizedOrder[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [accountHash, setAccountHash] = useState("all");
  const [instructions, setInstructions] = useState<string[]>([]);
  const [minRaw, setMinRaw] = useState("");
  const [maxRaw, setMaxRaw] = useState("");
  const [includeUnknownValue, setIncludeUnknownValue] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const [removed, setRemoved] = useState<Set<number>>(() => new Set());
  const [expanded, setExpanded] = useState<Set<string> | null>(null);
  const [armedKey, setArmedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<PendingBulk | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [results, setResults] = useState<CancelResultRow[] | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const refreshLive = useCallback(async (signal?: AbortSignal) => {
    const status = await fetchAuthStatus(signal);
    setAuth(status);
    if (!status.authenticated) {
      setLiveSnapshot(null);
      setLiveOrders([]);
      return status;
    }
    const snapshot = await fetchSnapshot(signal);
    if (signal?.aborted) return status;
    setLiveSnapshot(snapshot);
    setLiveOrders(normalizeSnapshot(snapshot));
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
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);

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

  const accounts = mode === "demo" ? demoAccounts : (liveSnapshot?.accounts ?? []);
  const effectiveAccount = accounts.some((account) => account.hashValue === accountHash) ? accountHash : "all";
  const allOrders = useMemo(
    () => (mode === "demo" ? demoWorkingOrders(removed) : liveOrders),
    [mode, removed, liveOrders],
  );
  const scoped = useMemo(
    () => (effectiveAccount === "all" ? allOrders : allOrders.filter((order) => order.accountHash === effectiveAccount)),
    [effectiveAccount, allOrders],
  );
  const groups = useMemo(() => groupByUnderlying(scoped), [scoped]);
  const totals = sumKnownValue(scoped);
  const shown = filtersBlocked ? scoped.length : applyFilters(scoped, filters).length;
  const hiddenCount = scoped.length - shown;
  const selectedAccount = accounts.find((account) => account.hashValue === effectiveAccount);

  function openSet(): Set<string> {
    if (expanded) return expanded;
    return new Set(groups[0] ? [groups[0].symbol] : []);
  }

  function ask(action: BulkAction, ticker?: string) {
    if (filtersBlocked || busy) return;
    const selected = selectForBulk(scoped, action, filters, ticker);
    if (selected.length === 0) return;
    const scopeLabel = ticker ?? (effectiveAccount === "all" ? "All accounts · all tickers" : `${selectedAccount?.label ?? "Account"} · all tickers`);
    setResults(null);
    setProgress(null);
    setPending({
      scopeLabel,
      action,
      orders: selected,
      requireAck: !ticker && action === "ALL",
    });
  }

  async function confirmBulk() {
    if (!pending || busy) return;
    setBusy(true);
    const collected: CancelResultRow[] = [];
    try {
      for (let index = 0; index < pending.orders.length; index += 1) {
        const order = pending.orders[index];
        if (!order) continue;
        setProgress({ done: index, total: pending.orders.length });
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
      setProgress(null);
      setResults(collected);
      setBusy(false);
    }
  }

  async function quickCancel(order: NormalizedOrder) {
    const key = orderKey(order);
    if (armedKey !== key) {
      setArmedKey(key);
      return;
    }
    setArmedKey(null);
    setBusy(true);
    try {
      if (mode === "demo") {
        setRemoved((prev) => {
          const next = new Set(prev);
          next.add(order.orderId);
          return next;
        });
        setToast(`Demo cancel sent for #${order.orderId}. ${order.description}`);
      } else {
        const outcome = await cancelLiveOrder(order.accountHash, order.orderId);
        setToast(
          outcome.ok
            ? `Cancelled #${order.orderId}.`
            : `#${order.orderId} ${outcome.uncertain ? "uncertain" : "not cancelled"}: ${outcome.message}`,
        );
        await refreshLive();
      }
    } catch (error) {
      setToast(error instanceof Error ? error.message : "Cancel failed");
    } finally {
      setBusy(false);
    }
  }

  const warnings = liveSnapshot?.warnings ?? [];

  return (
    <div className="page">
      <header className="top">
        <div className="brand">
          <span className="mark" aria-hidden="true">
            KS
          </span>
          <div>
            <h1>Order Kill Switch</h1>
            <p>Cancel working Schwab orders by side, strategy, and ticker.</p>
          </div>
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
          <label className="account">
            Account
            <select
              value={effectiveAccount}
              onChange={(event) => setAccountHash(event.target.value)}
            >
              <option value="all">All accounts</option>
              {accounts.map((account) => (
                <option key={account.hashValue} value={account.hashValue}>
                  {account.label}
                </option>
              ))}
            </select>
          </label>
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
                    setLiveOrders([]);
                    setLiveSnapshot(null);
                  });
                }}
              >
                Sign out
              </button>
            </>
          ) : (
            <a className="connect" href="/api/auth/login">
              Connect Schwab
            </a>
          )}
        </div>
      </header>

      {mode === "demo" ? (
        <p className="banner demo">
          Demo mode. These orders are fake. Cancels change this browser only and are not sent to Schwab. The book
          includes filled, canceled, rejected, and expired orders so you can see they do not appear.
        </p>
      ) : (
        <p className="banner live">
          Live mode. A confirmed cancel is sent to Schwab and cannot be undone. Deletes are paced to stay under the
          app order throttle (default 100/minute per account).
        </p>
      )}
      {authError ? <p className="banner bad">{authError}</p> : null}
      {loadError ? <p className="banner bad">{loadError}</p> : null}
      {warnings.map((warning) => (
        <p key={warning} className="banner warn">
          {warning}
        </p>
      ))}
      {toast ? (
        <p className="banner toast" role="status">
          {toast}
          <button type="button" className="text-button" onClick={() => setToast(null)}>
            Dismiss
          </button>
        </p>
      ) : null}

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
            {effectiveAccount === "all" ? "All accounts" : (selectedAccount?.label ?? "Account")}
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
          Counts follow the filters. Cancel ALL on this row asks for an extra confirmation because it covers every
          matching order in view. Per-ticker buttons are the same seven actions, limited to that underlying.
        </p>
      </section>

      {mode === "live" && !auth?.authenticated && !loading ? (
        <section className="panel empty-state">
          <h2>Connect a Schwab account</h2>
          <p>
            The server holds the app secret and the OAuth tokens. This page never sees them. Use demo mode to try the
            buttons first.
          </p>
          <a className="connect" href="/api/auth/login">
            Connect Schwab
          </a>
          {!auth?.configured ? <p className="hint">SCHWAB_CLIENT_ID and SCHWAB_CLIENT_SECRET are not set.</p> : null}
        </section>
      ) : null}

      {loading ? <p className="hint loading">Loading working orders…</p> : null}

      <section className="tickers" aria-label="Working orders by ticker">
        {groups.length === 0 && !loading ? (
          <p className="empty-state">No cancelable working orders in this scope.</p>
        ) : (
          groups.map((group) => (
            <TickerSection
              key={group.symbol}
              group={group}
              filters={filters}
              filtersBlocked={filtersBlocked}
              showHidden={showHidden}
              expanded={openSet().has(group.symbol)}
              busy={busy}
              armedKey={armedKey}
              onToggle={() => {
                setExpanded(() => {
                  const next = new Set(openSet());
                  if (next.has(group.symbol)) next.delete(group.symbol);
                  else next.add(group.symbol);
                  return next;
                });
              }}
              onAction={(action) => ask(action, group.symbol)}
              onQuickCancel={(order) => void quickCancel(order)}
            />
          ))
        )}
      </section>

      <details className="notes">
        <summary>How an order gets on a button</summary>
        <ul>
          <li>Only working statuses are listed. Filled, canceled, rejected, expired, replaced, and in-flight cancel or replace orders are omitted. An explicit Schwab <code>cancelable: false</code> is also omitted.</li>
          <li>Buy includes BUY, BUY_TO_COVER, BUY_TO_OPEN, and BUY_TO_CLOSE. Sell includes SELL, SELL_SHORT, SELL_SHORT_EXEMPT, SELL_TO_OPEN, and SELL_TO_CLOSE. EXCHANGE is only on All.</li>
          <li>Multi-leg orders match when any leg matches. The cancel is for the whole order.</li>
          <li>OCO and trigger parents are one cancel. Child order ids are not cancelled separately. A child becomes its own row only after the parent is no longer cancelable.</li>
          <li>Dollar value is remaining quantity × price × multiplier. Options use <code>optionMultiplier</code> or 100. Market orders use a quote mark when one exists; otherwise the value is unknown and sorts last. Mixed stock-and-option packages are priced from leg quotes, not the package limit.</li>
          <li>OCO value is the larger child when every child has a known value.</li>
        </ul>
      </details>

      {pending ? (
        <ConfirmDialog
          scopeLabel={pending.scopeLabel}
          action={pending.action}
          orders={pending.orders}
          requireAck={pending.requireAck}
          busy={busy}
          progress={progress}
          results={results}
          onDismiss={() => {
            if (busy) return;
            setPending(null);
            setResults(null);
            setProgress(null);
          }}
          onConfirm={() => void confirmBulk()}
        />
      ) : null}
    </div>
  );
}

function parseMoney(raw: string): { value: number | null; invalid: boolean } {
  const trimmed = raw.trim();
  if (trimmed === "") return { value: null, invalid: false };
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0) return { value: null, invalid: true };
  return { value, invalid: false };
}

function readMode(): Mode {
  try {
    return localStorage.getItem("killswitch-mode") === "live" ? "live" : "demo";
  } catch {
    return "demo";
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
