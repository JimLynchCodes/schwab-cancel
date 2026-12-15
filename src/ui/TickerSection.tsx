import { openCloseBadge } from "../../shared/openClose";
import { applyFilters } from "../../shared/orders";
import type { BulkAction, NormalizedOrder, OrderFilters, TickerGroup } from "../../shared/types";
import { formatMoney, formatOrderPrice, formatQuantity, formatValueCaption, formatWhen, orderKey } from "../format";
import { ActionButtons } from "./ActionButtons";

interface TickerSectionProps {
  group: TickerGroup;
  filters: OrderFilters;
  filtersBlocked: boolean;
  showHidden: boolean;
  expanded: boolean;
  busy: boolean;
  armCancels: boolean;
  armedKey: string | null;
  onToggle: () => void;
  onAction: (action: BulkAction) => void;
  onQuickCancel: (order: NormalizedOrder) => void;
}

export function TickerSection({
  group,
  filters,
  filtersBlocked,
  showHidden,
  expanded,
  busy,
  armCancels,
  armedKey,
  onToggle,
  onAction,
  onQuickCancel,
}: TickerSectionProps) {
  const matching = filtersBlocked ? group.orders : applyFilters(group.orders, filters);
  const hiddenCount = group.orders.length - matching.length;
  const rows = showHidden || filtersBlocked ? group.orders : matching;
  const buttonOrders = filtersBlocked ? [] : matching;

  return (
    <article className="ticker">
      <header className="ticker-head">
        <button type="button" className="ticker-toggle" aria-expanded={expanded} onClick={onToggle}>
          <span className="chevron" aria-hidden="true">
            {expanded ? "▾" : "▸"}
          </span>
          <span className="symbol">{group.symbol}</span>
          <span className="ticker-meta">
            {group.orders.length} working
            {hiddenCount > 0 ? ` · ${hiddenCount} hidden` : ""}
            {" · "}
            {formatMoney(group.totalKnownValue)}
            {group.unknownCount > 0 ? ` · ${group.unknownCount} unknown` : ""}
          </span>
        </button>
        <ActionButtons
          orders={buttonOrders}
          filters={filters}
          filtersBlocked={filtersBlocked}
          busy={busy}
          compact
          label={`${group.symbol} cancels`}
          onAction={onAction}
        />
      </header>
      {expanded ? (
        rows.length === 0 ? (
          <p className="empty-row">No working orders on {group.symbol}.</p>
        ) : (
          <div className="table-wrap">
            <table className="orders">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Qty</th>
                  <th>Price</th>
                  <th>Status</th>
                  <th>Value</th>
                  <th>Account</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((order) => {
                  const excluded = !filtersBlocked && !matching.includes(order);
                  const key = orderKey(order);
                  return (
                    <tr key={key} className={excluded ? "dimmed" : undefined}>
                      <td data-label="Order">
                        <div className="order-title">{order.description}</div>
                        <div className="badges">
                          {order.isMultiLeg ? <span className="badge">Multi-leg</span> : null}
                          {order.strategyLabel && order.strategyLabel !== "MULTI-LEG" ? (
                            <span className="badge">{order.strategyLabel}</span>
                          ) : null}
                          {order.orderType ? <span className="badge quiet">{order.orderType}</span> : null}
                          {order.duration ? <span className="badge quiet">{order.duration}</span> : null}
                          {openCloseBadges(order).map((badge) => (
                            <span key={badge.label} className={badge.warn ? "badge warn" : "badge quiet"}>
                              {badge.label}
                            </span>
                          ))}
                          {excluded ? <span className="badge warn">Excluded from bulk</span> : null}
                        </div>
                        {order.trail ? <div className="trail-line">{order.trail}</div> : null}
                        {order.children.length > 0 ? (
                          <ul className="children">
                            {order.children.map((child) => (
                              <li key={`${key}-${child.orderId ?? child.description}`}>
                                <div>
                                  Child {child.orderId ?? "—"} · {child.status || child.orderType} · {child.description}
                                </div>
                                {child.detail ? <div className="child-detail">{child.detail}</div> : null}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        <div className="order-id">
                          #{order.orderId}
                          {formatWhen(order.enteredTime) ? ` · ${formatWhen(order.enteredTime)}` : ""}
                        </div>
                      </td>
                      <td data-label="Qty">{formatQuantity(order)}</td>
                      <td data-label="Price">{formatOrderPrice(order)}</td>
                      <td data-label="Status">
                        <span className={statusClass(order.status)}>{order.status}</span>
                      </td>
                      <td data-label="Value">
                        <div className="value">{formatMoney(order.value.amount, order.value.estimated)}</div>
                        <div className="value-caption">{formatValueCaption(order.value)}</div>
                      </td>
                      <td data-label="Account">{order.accountLabel}</td>
                      <td data-label="Cancel">
                        <button
                          type="button"
                          className={armCancels && armedKey === key ? "row-cancel armed" : "row-cancel"}
                          disabled={busy}
                          onClick={() => onQuickCancel(order)}
                        >
                          {armCancels && armedKey === key ? "Confirm" : "Cancel"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      ) : null}
    </article>
  );
}

function openCloseBadges(order: NormalizedOrder): Array<{ label: string; warn: boolean }> {
  const badges: Array<{ label: string; warn: boolean }> = [];
  const seen = new Set<string>();
  for (const leg of order.legs) {
    if (!leg.openClose) continue;
    if (leg.openClose !== "UNKNOWN" && leg.instruction === leg.openClose) continue;
    const label = openCloseBadge(leg.openClose);
    if (seen.has(label)) continue;
    seen.add(label);
    badges.push({ label, warn: leg.openClose === "UNKNOWN" });
  }
  return badges;
}

function statusClass(status: string): string {
  if (status === "WORKING" || status === "QUEUED" || status === "ACCEPTED" || status === "NEW") return "status live";
  if (status.startsWith("AWAITING") || status.startsWith("PENDING")) return "status wait";
  return "status";
}
