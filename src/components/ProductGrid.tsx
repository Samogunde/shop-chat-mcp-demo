import type { Product } from "../../shared/protocol";
import { money } from "../format";

interface Props {
  products: Product[];
  disabled: boolean;
  onAdd: (product: Product) => void;
}

export function ProductGrid({ products, disabled, onAdd }: Props) {
  return (
    <ul className="product-grid" aria-label="Products">
      {products.map((p) => (
        <li key={p.id} className="product-card">
          <div className={`product-tile cat-${p.category}`} aria-hidden="true">
            {p.name.charAt(0)}
          </div>
          <div className="product-body">
            <p className="product-name">{p.name}</p>
            <p className="product-meta">
              {p.id} · {p.category}
            </p>
            <p className="product-desc">{p.description}</p>
            <div className="product-foot">
              <span className="product-price">{money(p.price)}</span>
              <span className={p.stock <= 10 ? "stock stock-low" : "stock"}>{p.stock} in stock</span>
            </div>
            <button type="button" className="btn btn-small btn-secondary" disabled={disabled} onClick={() => onAdd(p)}>
              Add to cart
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}
