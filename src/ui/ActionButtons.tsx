import { selectForBulk } from "../../shared/orders";
import { ACTION_LABELS, ACTION_SHORT, BULK_ACTIONS, type BulkAction, type NormalizedOrder, type OrderFilters } from "../../shared/types";

interface ActionButtonsProps {
  orders: NormalizedOrder[];
  filters: OrderFilters;
  filtersBlocked: boolean;
  busy: boolean;
  compact?: boolean;
  label: string;
  onAction: (action: BulkAction) => void;
}

export function ActionButtons({
  orders,
  filters,
  filtersBlocked,
  busy,
  compact = false,
  label,
  onAction,
}: ActionButtonsProps) {
  return (
    <div className={compact ? "actions compact" : "actions"} role="group" aria-label={label}>
      {BULK_ACTIONS.map((action) => {
        const count = filtersBlocked ? 0 : selectForBulk(orders, action, filters).length;
        const tone = action === "ALL" ? "all" : action === "BUY" || action.startsWith("BUY_") ? "buy" : "sell";
        return (
          <button
            key={action}
            type="button"
            className={`action tone-${tone}`}
            disabled={busy || filtersBlocked || count === 0}
            title={ACTION_LABELS[action]}
            aria-label={`${ACTION_LABELS[action]}, ${count} ${count === 1 ? "order" : "orders"}`}
            onClick={() => onAction(action)}
          >
            {compact ? (
              <span className="action-name">{ACTION_SHORT[action]}</span>
            ) : (
              <>
                <span className="action-name long">{ACTION_LABELS[action]}</span>
                <span className="action-name short">{ACTION_SHORT[action]}</span>
              </>
            )}
            <span className="action-count">{filtersBlocked ? "—" : count}</span>
          </button>
        );
      })}
    </div>
  );
}
