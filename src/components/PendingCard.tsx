import type { PendingAction } from "../../shared/protocol";
import { time } from "../format";

export type PendingState = "waiting" | "working" | "confirmed" | "cancelled" | "expired" | "failed";

const RESOLVED: Record<Exclude<PendingState, "waiting" | "working">, string> = {
  confirmed: "Confirmed and done",
  cancelled: "Cancelled. Nothing changed",
  expired: "Expired or already used",
  failed: "Could not be completed",
};

interface Props {
  pending: PendingAction;
  state: PendingState;
  onDecide: (token: string, decision: "confirm" | "cancel") => void;
}

export function PendingCard({ pending, state, onDecide }: Props) {
  const open = state === "waiting" || state === "working";
  return (
    <section className={`card pending-card pending-${state}`} aria-label="Action waiting for your confirmation">
      <header className="card-head">
        <h3 className="card-title">{open ? "Please confirm" : "Confirmation"}</h3>
        <span className={`badge ${open ? "badge-pending" : `badge-${state}`}`}>{open ? "Nothing changed yet" : RESOLVED[state as keyof typeof RESOLVED]}</span>
      </header>
      <p className="pending-summary">{pending.summary}</p>
      {open ? (
        <>
          <div className="button-row">
            <button type="button" className="btn btn-primary" disabled={state === "working"} onClick={() => onDecide(pending.token, "confirm")}>
              {state === "working" ? "Working…" : "Confirm"}
            </button>
            <button type="button" className="btn btn-secondary" disabled={state === "working"} onClick={() => onDecide(pending.token, "cancel")}>
              Cancel
            </button>
          </div>
          <p className="hint">Valid until {time(pending.expiresAt)}. Only you can approve this, not the assistant.</p>
        </>
      ) : null}
    </section>
  );
}
