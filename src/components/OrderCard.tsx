import type { OrderView } from "../../shared/protocol";
import { money } from "../format";

const LABEL: Record<OrderView["status"], string> = {
  processing: "Processing",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

export function OrderCard({ order }: { order: OrderView }) {
  return (
    <section className="card order-card" aria-label={`Order ${order.id}`}>
      <header className="card-head">
        <h3 className="card-title">{order.id}</h3>
        <span className={`badge badge-${order.status}`}>{LABEL[order.status]}</span>
      </header>
      <ul className="line-list">
        {order.items.map((i) => (
          <li key={i.productId}>
            <span>
              {i.quantity} × {i.name}
            </span>
            <span>{money(i.quantity * i.unitPrice)}</span>
          </li>
        ))}
      </ul>
      <footer className="card-foot">
        <span>
          Placed {order.placedOn}
          {order.estimatedDelivery && order.status !== "cancelled" ? ` · ${order.status === "delivered" ? "Delivered" : "Est. delivery"} ${order.estimatedDelivery}` : ""}
        </span>
        <strong>{money(order.total)}</strong>
      </footer>
    </section>
  );
}
