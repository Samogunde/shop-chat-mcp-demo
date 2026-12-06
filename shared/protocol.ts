// Types shared by the browser app and the Node server. Types only: no runtime code.

export type Category = "kitchen" | "home" | "office" | "outdoor" | "accessories";

export interface Product {
  id: string;
  name: string;
  category: Category;
  price: number;
  stock: number;
  description: string;
  tags: string[];
}

export type OrderStatus = "processing" | "shipped" | "delivered" | "cancelled";

export interface OrderLine {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
}

export interface OrderView {
  id: string;
  status: OrderStatus;
  placedOn: string;
  estimatedDelivery?: string;
  items: OrderLine[];
  total: number;
}

export interface CartSummary {
  items: OrderLine[];
  itemCount: number;
  total: number;
}

/** The tools that change data. Each one needs a second call carrying a confirm token. */
export type MutatingToolName = "add_to_cart" | "cancel_order";

export interface PendingAction {
  token: string;
  tool: MutatingToolName;
  summary: string;
  /** ISO timestamp. After this the token no longer works. */
  expiresAt: string;
}

/** What one tool call looked like, shown in the chat so visitors can see MCP at work. */
export interface ToolTrace {
  id: string;
  name: string;
  args: Record<string, unknown>;
  isError: boolean;
  text: string;
  /** The tool's structuredContent, if it returned any. */
  data?: ToolData;
}

export type ToolData =
  | { kind: "products"; query: string; count: number; products: Product[] }
  | { kind: "order"; order: OrderView }
  | { kind: "pending_confirmation"; pending: PendingAction }
  | { kind: "cart_updated"; message: string; cart: CartSummary }
  | { kind: "order_cancelled"; message: string; order: OrderView }
  | { kind: "error"; message: string };

export interface ChatRequest {
  sessionId: string;
  message: string;
}

export interface DecisionRequest {
  sessionId: string;
  token: string;
  decision: "confirm" | "cancel";
}

/** How a Confirm or Cancel press ended. */
export type DecisionOutcome = "confirmed" | "cancelled" | "expired" | "failed";

export interface ChatResponse {
  reply: string;
  /** Only set on replies to a Confirm or Cancel press. */
  outcome?: DecisionOutcome;
  toolCalls: ToolTrace[];
  /** Actions waiting for the visitor to press Confirm or Cancel. */
  pending: PendingAction[];
  cart: CartSummary;
}

export interface ToolInfo {
  name: string;
  description: string;
  readOnly: boolean;
  needsConfirmation: boolean;
}

export interface ToolsResponse {
  engine: string;
  tools: ToolInfo[];
}
