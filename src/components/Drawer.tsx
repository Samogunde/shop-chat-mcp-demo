import { useEffect, useState } from "react";
import type { CartSummary, ToolsResponse } from "../../shared/protocol";
import { fetchTools } from "../api";
import { money } from "../format";

export function CartPanel({ cart }: { cart: CartSummary }) {
  return (
    <section className="panel" aria-label="Cart">
      <h2 className="panel-title">Your cart</h2>
      {cart.items.length === 0 ? (
        <p className="hint">Empty. Ask the assistant to add something.</p>
      ) : (
        <>
          <ul className="line-list">
            {cart.items.map((i) => (
              <li key={i.productId}>
                <span>
                  {i.quantity} × {i.name}
                </span>
                <span>{money(i.quantity * i.unitPrice)}</span>
              </li>
            ))}
          </ul>
          <p className="panel-total">
            <span>Total</span>
            <strong>{money(cart.total)}</strong>
          </p>
        </>
      )}
    </section>
  );
}

export function AboutPanel() {
  const [info, setInfo] = useState<ToolsResponse | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    fetchTools()
      .then((r) => live && setInfo(r))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  return (
    <section className="panel" aria-label="About this demo">
      <h2 className="panel-title">About this demo</h2>
      <p>
        A chat UI talking to a Node.js MCP server. The shop data is fake and private to your tab. Tools that change data return a pending action first, and
        nothing happens until you press <strong>Confirm</strong>.
      </p>
      <p>
        <strong>Who answers:</strong> {info ? info.engine : "a rule-based stub"}. It maps your words to tool calls with simple rules. A real model can replace it.
      </p>
      {failed ? <p className="hint">Couldn't load the tool list.</p> : null}
      {info ? (
        <ul className="tool-list">
          {info.tools.map((t) => (
            <li key={t.name}>
              <code>{t.name}</code>
              <span className={t.needsConfirmation ? "badge badge-pending" : "badge badge-delivered"}>{t.needsConfirmation ? "asks to confirm" : "read only"}</span>
              <span className="tool-desc">{t.description}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
