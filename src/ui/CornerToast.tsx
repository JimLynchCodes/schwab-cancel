import { useEffect, useState } from "react";
import type { CancelResultRow } from "./ConfirmDialog";

interface CornerToastProps {
  headline: string;
  running: boolean;
  failures: CancelResultRow[];
  onDismiss: () => void;
}

export function CornerToast({ headline, running, failures, onDismiss }: CornerToastProps) {
  const [open, setOpen] = useState(failures.length > 0);

  useEffect(() => {
    if (failures.length > 0) setOpen(true);
  }, [failures.length]);

  return (
    <aside className={failures.length > 0 ? "corner-toast bad" : "corner-toast"} role="status" aria-live="polite">
      <p className="corner-headline">{headline}</p>
      {failures.length > 0 ? (
        <button type="button" className="text-button" onClick={() => setOpen((current) => !current)}>
          {open ? "Hide failed orders" : `Show ${failures.length} failed`}
        </button>
      ) : null}
      {open && failures.length > 0 ? (
        <ul className="corner-failures">
          {failures.map((row) => (
            <li key={`${row.accountLabel}-${row.orderId}`}>
              <strong>
                #{row.orderId} {row.uncertain ? "uncertain" : "failed"}
              </strong>
              <span>
                {row.accountLabel} · {row.description}
              </span>
              <span>{row.message}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {running ? null : (
        <button type="button" className="text-button" onClick={onDismiss}>
          Dismiss
        </button>
      )}
    </aside>
  );
}
