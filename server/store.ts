import { randomBytes } from "node:crypto";
import type {
  CartSummary,
  Category,
  MutatingToolName,
  OrderLine,
  OrderStatus,
  OrderView,
  PendingAction,
  Product,
} from "../shared/protocol.js";
import productsSeed from "./data/products.json" with { type: "json" };
import ordersSeed from "./data/orders.json" with { type: "json" };

export const CONFIRM_TTL_MS = 5 * 60 * 1000;
const MAX_PENDING = 25;
const MAX_QUANTITY_PER_CALL = 10;

interface RawOrder {
  id: string;
  status: OrderStatus;
  placedOn: string;
  estimatedDelivery?: string;
  items: { productId: string; quantity: number }[];
}

type StoredPending =
  | { token: string; tool: "add_to_cart"; args: { productId: string; quantity: number }; summary: string; expiresAt: number }
  | { token: string; tool: "cancel_order"; args: { orderId: string }; summary: string; expiresAt: number };

export type Result<T> = ({ ok: true } & T) | { ok: false; error: string };

export interface SearchFilters {
  query?: string;
  category?: Category;
  maxPrice?: number;
  limit?: number;
}

const money = (n: number) => `$${n.toFixed(2)}`;

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1)
    .map(singular);
}

function singular(token: string): string {
  if (token.length > 3 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss")) return token.slice(0, -1);
  return token;
}

/**
 * One visitor's shop: catalogue, orders, cart and pending confirmations.
 * Every chat session gets its own copy, so visitors cannot change each other's data.
 */
export class ShopStore {
  readonly products: Product[];
  private orders: RawOrder[];
  private cart = new Map<string, number>();
  private pending = new Map<string, StoredPending>();

  constructor(private now: () => number = Date.now) {
    this.products = structuredClone(productsSeed) as Product[];
    this.orders = structuredClone(ordersSeed) as RawOrder[];
  }

  // ---------- reads ----------

  getProduct(id: string): Product | undefined {
    return this.products.find((p) => p.id.toLowerCase() === id.trim().toLowerCase());
  }

  searchProducts({ query = "", category, maxPrice, limit = 12 }: SearchFilters): Product[] {
    const wanted = tokenize(query);
    const scored: { product: Product; score: number }[] = [];
    for (const product of this.products) {
      if (category && product.category !== category) continue;
      if (maxPrice !== undefined && product.price > maxPrice) continue;
      const nameTokens = new Set(tokenize(product.name));
      const allTokens = new Set([
        ...nameTokens,
        ...tokenize(product.category),
        ...tokenize(product.description),
        ...product.tags.flatMap(tokenize),
      ]);
      const matches = (t: string) => allTokens.has(t) || [...allTokens].some((h) => t.length >= 3 && h.startsWith(t));
      if (!wanted.every(matches)) continue;
      scored.push({ product, score: wanted.filter((t) => nameTokens.has(t)).length });
    }
    scored.sort((a, b) => b.score - a.score || a.product.name.localeCompare(b.product.name));
    return scored.slice(0, limit).map((s) => s.product);
  }

  getOrder(id: string): OrderView | undefined {
    const raw = this.orders.find((o) => o.id.toLowerCase() === id.trim().toLowerCase());
    return raw ? this.viewOrder(raw) : undefined;
  }

  cartSummary(): CartSummary {
    const items: OrderLine[] = [];
    for (const [productId, quantity] of this.cart) {
      const product = this.getProduct(productId);
      if (product) items.push({ productId, name: product.name, quantity, unitPrice: product.price });
    }
    return {
      items,
      itemCount: items.reduce((n, i) => n + i.quantity, 0),
      total: items.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0),
    };
  }

  // ---------- step 1: stage a change (nothing is modified) ----------

  stageAddToCart(productId: string, quantity: number): Result<{ pending: PendingAction }> {
    const product = this.getProduct(productId);
    if (!product) return { ok: false, error: `No product with id "${productId}".` };
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY_PER_CALL) {
      return { ok: false, error: `Quantity must be a whole number from 1 to ${MAX_QUANTITY_PER_CALL}.` };
    }
    const inCart = this.cart.get(product.id) ?? 0;
    if (inCart + quantity > product.stock) {
      return { ok: false, error: `Only ${product.stock} of "${product.name}" in stock (${inCart} already in the cart).` };
    }
    const summary = `Add ${quantity} × ${product.name} to the cart (${money(quantity * product.price)})`;
    return this.addPending({ tool: "add_to_cart", args: { productId: product.id, quantity }, summary });
  }

  stageCancelOrder(orderId: string): Result<{ pending: PendingAction }> {
    const order = this.orders.find((o) => o.id.toLowerCase() === orderId.trim().toLowerCase());
    if (!order) return { ok: false, error: `No order with id "${orderId}".` };
    if (order.status !== "processing") {
      return { ok: false, error: `Order ${order.id} is ${order.status} and can no longer be cancelled. Only processing orders can be cancelled.` };
    }
    const view = this.viewOrder(order);
    const summary = `Cancel order ${order.id} (${view.items.length} item${view.items.length === 1 ? "" : "s"}, ${money(view.total)})`;
    return this.addPending({ tool: "cancel_order", args: { orderId: order.id }, summary });
  }

  // ---------- step 2: commit with the token ----------

  /** Look at a pending action without using it. Returns undefined if unknown or expired. */
  peekPending(token: string): PendingAction | undefined {
    this.purgeExpired();
    const p = this.pending.get(token);
    return p ? this.publicPending(p) : undefined;
  }

  /** Throw a pending action away (the visitor pressed Cancel). */
  discard(token: string): boolean {
    return this.pending.delete(token);
  }

  /**
   * Run the staged change. The token works once, only for the tool that issued it,
   * and only before it expires.
   */
  commit(
    tool: MutatingToolName,
    token: string,
    claimed: { productId?: string; quantity?: number; orderId?: string } = {},
  ): Result<{ kind: "cart_updated"; message: string; cart: CartSummary } | { kind: "order_cancelled"; message: string; order: OrderView }> {
    this.purgeExpired();
    const p = this.pending.get(token);
    if (!p) return { ok: false, error: "That confirmation token is unknown, already used, or expired. Ask for the action again." };
    if (p.tool !== tool) return { ok: false, error: `That token was issued for ${p.tool}, not ${tool}.` };
    // The arguments were fixed by the first call. A second call may not quietly change them.
    const same =
      p.tool === "add_to_cart"
        ? (claimed.productId === undefined || claimed.productId.toLowerCase() === p.args.productId.toLowerCase()) &&
          (claimed.quantity === undefined || claimed.quantity === p.args.quantity)
        : claimed.orderId === undefined || claimed.orderId.toLowerCase() === p.args.orderId.toLowerCase();
    if (!same) return { ok: false, error: "The arguments do not match the pending action. Send the token on its own, or start again." };
    this.pending.delete(token); // single use, even if the action then fails

    if (p.tool === "add_to_cart") {
      const product = this.getProduct(p.args.productId);
      if (!product) return { ok: false, error: "That product no longer exists." };
      const inCart = this.cart.get(product.id) ?? 0;
      if (inCart + p.args.quantity > product.stock) return { ok: false, error: `Not enough stock for "${product.name}" any more.` };
      this.cart.set(product.id, inCart + p.args.quantity);
      return { ok: true, kind: "cart_updated", message: `Added ${p.args.quantity} × ${product.name} to the cart.`, cart: this.cartSummary() };
    }

    const order = this.orders.find((o) => o.id === p.args.orderId);
    if (!order) return { ok: false, error: "That order no longer exists." };
    if (order.status !== "processing") return { ok: false, error: `Order ${order.id} is ${order.status} and can no longer be cancelled.` };
    order.status = "cancelled";
    return { ok: true, kind: "order_cancelled", message: `Order ${order.id} has been cancelled.`, order: this.viewOrder(order) };
  }

  // ---------- internals ----------

  private addPending(p: Omit<StoredPending, "token" | "expiresAt">): Result<{ pending: PendingAction }> {
    this.purgeExpired();
    if (this.pending.size >= MAX_PENDING) {
      return { ok: false, error: "Too many unconfirmed actions. Confirm or cancel some first." };
    }
    const token = `cfm_${randomBytes(12).toString("hex")}`;
    const stored = { ...p, token, expiresAt: this.now() + CONFIRM_TTL_MS } as StoredPending;
    this.pending.set(token, stored);
    return { ok: true, pending: this.publicPending(stored) };
  }

  private publicPending(p: StoredPending): PendingAction {
    return { token: p.token, tool: p.tool, summary: p.summary, expiresAt: new Date(p.expiresAt).toISOString() };
  }

  private purgeExpired() {
    const t = this.now();
    for (const [token, p] of this.pending) if (p.expiresAt <= t) this.pending.delete(token);
  }

  private viewOrder(raw: RawOrder): OrderView {
    const items: OrderLine[] = raw.items.map((line) => {
      const product = this.getProduct(line.productId);
      return { productId: line.productId, name: product?.name ?? line.productId, quantity: line.quantity, unitPrice: product?.price ?? 0 };
    });
    return {
      id: raw.id,
      status: raw.status,
      placedOn: raw.placedOn,
      estimatedDelivery: raw.estimatedDelivery,
      items,
      total: items.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0),
    };
  }
}
