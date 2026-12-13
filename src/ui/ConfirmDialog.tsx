import { useEffect, useId, useState } from "react";
import { matchNote, sumKnownValue } from "../../shared/orders";
import { ACTION_LABELS, type BulkAction, type NormalizedOrder } from "../../shared/types";
import { formatMoney, formatOrderPrice } from "../format";

export interface CancelResultRow {
  orderId: number;
  accountLabel: string;
  description: string;
  ok: boolean;
  uncertain: boolean;
  message: string;
}

interface ConfirmDialogProps {
  scopeLabel: string;
  action: BulkAction;
  orders: NormalizedOrder[];
  requireAck: boolean;
  busy: boolean;
  progress: { done: number; total: number } | null;
  results: CancelResultRow[] | null;
  /** "report" is the full summary after a cancel that was not confirmed in this dialog. */
  intent?: "confirm" | "report";
  onDismiss: () => void;
  onConfirm: () => void;
}

export function ConfirmDialog({
  scopeLabel,
  action,
  orders,
  requireAck,
  busy,
  progress,
  results,
  intent = "confirm",
  onDismiss,
  onConfirm,
}: ConfirmDialogProps) {
  const titleId = useId();
  const [acked, setAcked] = useState(false);
  const totals = sumKnownValue(orders);
  const successes = results?.filter((row) => row.ok).length ?? 0;
  const failures = results ? results.length - successes : 0;

  useEffect(() => {
    setAcked(false);
  }, [action, scopeLabel, orders]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onDismiss();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onDismiss]);

  return (
    <div className="backdrop" role="presentation" onMouseDown={() => { if (!busy) onDismiss(); }}>
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <p className="kicker">{scopeLabel}</p>
        <h2 id={titleId}>{results ? "Cancel results" : intent === "report" ? "Cancelling" : ACTION_LABELS[action]}</h2>
        {results ? (
          <>
            <p className="lede">
              {successes} cancelled, {failures} failed
              {results.some((row) => row.uncertain) ? ". Uncertain rows were not retried." : "."} The book refreshes
              after this list.
            </p>
            <ul className="result-list">
              {results.map((row) => (
                <li key={`${row.accountLabel}-${row.orderId}`} className={row.ok ? "ok" : "bad"}>
                  <strong>
                    #{row.orderId} {row.ok ? "cancelled" : row.uncertain ? "uncertain" : "failed"}
                  </strong>
                  <span>
                    {row.accountLabel} · {row.description}
                  </span>
                  <span>{row.message}</span>
                </li>
              ))}
            </ul>
            <div className="dialog-actions">
              <button type="button" className="text-button" onClick={onDismiss} disabled={busy}>
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="lede">
              This will cancel <strong>{orders.length}</strong> working {orders.length === 1 ? "order" : "orders"} in{" "}
              {scopeLabel}. Known value {formatMoney(totals.total)}
              {totals.unknown > 0 ? ` · ${totals.unknown} unknown` : ""}. This cannot be undone.
            </p>
            {progress ? (
              <p className="progress" aria-live="polite">
                Cancelling {Math.min(progress.done + 1, progress.total)} of {progress.total}…
              </p>
            ) : null}
            <ol className="confirm-list">
              {orders.map((order) => {
                const note = matchNote(order, action);
                return (
                  <li key={`${order.accountHash}:${order.orderId}`}>
                    <div className="confirm-main">
                      <span className="symbol">{order.underlyingSymbols.join(", ")}</span>
                      <span>{order.description}</span>
                      <span className="confirm-value">{formatMoney(order.value.amount, order.value.estimated)}</span>
                    </div>
                    <div className="confirm-sub">
                      #{order.orderId} · {order.status} · {formatOrderPrice(order)} · {order.accountLabel}
                    </div>
                    {order.trail ? <div className="trail-line">{order.trail}</div> : null}
                    {note ? <p className="confirm-note">{note}</p> : null}
                  </li>
                );
              })}
            </ol>
            {intent === "report" ? null : requireAck ? (
              <label className="check ack">
                <input
                  type="checkbox"
                  checked={acked}
                  disabled={busy}
                  autoFocus
                  onChange={(event) => setAcked(event.target.checked)}
                />
                I understand this cancels every filtered working order currently in view.
              </label>
            ) : null}
            {intent === "report" ? null : (
            <div className="dialog-actions">
              <button type="button" className="text-button" onClick={onDismiss} disabled={busy}>
                Keep orders
              </button>
              <button
                type="button"
                className="action tone-all"
                disabled={busy || (requireAck && !acked)}
                autoFocus={!requireAck}
                onClick={onConfirm}
              >
                {busy ? "Cancelling…" : `Cancel ${orders.length} ${orders.length === 1 ? "order" : "orders"}`}
              </button>
            </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
