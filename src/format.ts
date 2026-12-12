import type { NormalizedOrder, OrderValue } from "../shared/types";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function formatMoney(amount: number | null, estimated = false): string {
  if (amount == null) return "Unknown";
  const text = usd.format(amount);
  return estimated ? `~${text}` : text;
}

export function formatValueCaption(value: OrderValue): string {
  if (value.amount == null) return "no price or quote";
  const labels: Record<OrderValue["source"], string> = {
    limit: "limit",
    stop: "stop",
    net: "net",
    quote: "mark",
    "strategy-oco-max": "larger OCO leg",
    "strategy-sum": "sum of child orders",
    unknown: "unknown",
  };
  const multiplier = value.multiplier !== 1 ? ` × ${value.multiplier}` : "";
  return `${labels[value.source]}${multiplier}`;
}

export function formatOrderPrice(order: NormalizedOrder): string {
  if (order.orderType === "MARKET" || order.orderType === "MARKET_ON_CLOSE") return "Market";
  if (order.orderType === "NET_ZERO") return "Net 0.00";
  if (order.orderType.startsWith("NET_") && order.price != null) {
    return `Net ${usd.format(Math.abs(order.price))}`;
  }
  if (order.price != null && order.price > 0) return usd.format(order.price);
  if (order.stopPrice != null && order.stopPrice > 0) return `Stop ${usd.format(order.stopPrice)}`;
  return "—";
}

export function formatQuantity(order: NormalizedOrder): string {
  const remaining = formatNumber(order.remainingQuantity);
  if (order.filledQuantity > 0 && order.quantity !== order.remainingQuantity) {
    return `${remaining} left of ${formatNumber(order.quantity)}`;
  }
  return remaining;
}

export function formatNumber(value: number): string {
  if (Number.isInteger(value)) return value.toLocaleString("en-US");
  return value.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

export function formatWhen(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function orderKey(order: NormalizedOrder): string {
  return `${order.accountHash}:${order.orderId}`;
}
