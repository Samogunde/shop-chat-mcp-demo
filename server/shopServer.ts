import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { PendingAction, ToolData } from "../shared/protocol.js";
import type { ShopStore } from "./store.js";

const CATEGORIES = ["kitchen", "home", "office", "outdoor", "accessories"] as const;

const CONFIRM_RULE =
  "This tool changes data, so it works in two steps. Call it with the arguments first: it returns a pending action and a confirm_token, and nothing has changed yet. " +
  "The action only runs on a second call that passes that confirm_token, and only the human user may approve it, using the Confirm button in the app.";

function reply(text: string, data: ToolData) {
  return { content: [{ type: "text" as const, text }], structuredContent: data as unknown as Record<string, unknown> };
}

function failure(message: string) {
  return { ...reply(message, { kind: "error", message }), isError: true as const };
}

function pendingReply(pending: PendingAction) {
  const text =
    `PENDING CONFIRMATION. Nothing has changed yet. ${pending.summary}. ` +
    `The user must approve this. confirm_token=${pending.token} (single use, expires ${pending.expiresAt}).`;
  return reply(text, { kind: "pending_confirmation", pending });
}

/** Builds the MCP server for one shop (one visitor session). */
export function createShopServer(store: ShopStore): McpServer {
  const server = new McpServer(
    { name: "shop-demo", version: "1.0.0" },
    {
      instructions:
        "Tools for a small demo shop. search_products and get_order_status only read data. " +
        "add_to_cart and cancel_order change data and always need a confirm_token from a first call, approved by the user.",
    },
  );

  server.registerTool(
    "search_products",
    {
      title: "Search products",
      description: "Search the product catalogue by text, category or maximum price. Read only.",
      inputSchema: {
        query: z.string().max(100).optional().describe("Words to look for, e.g. 'desk lamp'. Leave empty to list everything."),
        category: z.enum(CATEGORIES).optional().describe("Only products in this category."),
        max_price: z.number().positive().optional().describe("Only products at or below this price in USD."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ query, category, max_price }) => {
      const products = store.searchProducts({ query, category, maxPrice: max_price });
      const text = products.length
        ? `Found ${products.length} product(s):\n` + products.map((p) => `${p.id} ${p.name} $${p.price.toFixed(2)} (${p.stock} in stock)`).join("\n")
        : "No products matched.";
      return reply(text, { kind: "products", query: query ?? "", count: products.length, products });
    },
  );

  server.registerTool(
    "get_order_status",
    {
      title: "Get order status",
      description: "Look up an order by its id, for example ORD-1001. Read only.",
      inputSchema: { order_id: z.string().min(1).max(20).describe("Order id such as ORD-1001.") },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ order_id }) => {
      const order = store.getOrder(order_id);
      if (!order) return failure(`No order with id "${order_id}".`);
      const when = order.estimatedDelivery ? ` Estimated delivery: ${order.estimatedDelivery}.` : "";
      return reply(`Order ${order.id} is ${order.status}. Placed ${order.placedOn}. Total $${order.total.toFixed(2)}.${when}`, { kind: "order", order });
    },
  );

  server.registerTool(
    "add_to_cart",
    {
      title: "Add to cart",
      description: `Add a product to the visitor's cart. ${CONFIRM_RULE}`,
      inputSchema: {
        product_id: z.string().max(20).optional().describe("Product id such as P-107. Required on the first call."),
        quantity: z.number().int().min(1).max(10).optional().describe("How many to add. Defaults to 1."),
        confirm_token: z.string().max(100).optional().describe("Token from the pending action. Second call only."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ product_id, quantity, confirm_token }) => {
      if (confirm_token) {
        const done = store.commit("add_to_cart", confirm_token, { productId: product_id, quantity });
        return done.ok && done.kind === "cart_updated"
          ? reply(done.message, { kind: "cart_updated", message: done.message, cart: done.cart })
          : failure(done.ok ? "Unexpected result." : done.error);
      }
      if (!product_id) return failure("product_id is required.");
      const staged = store.stageAddToCart(product_id, quantity ?? 1);
      return staged.ok ? pendingReply(staged.pending) : failure(staged.error);
    },
  );

  server.registerTool(
    "cancel_order",
    {
      title: "Cancel order",
      description: `Cancel an order that is still processing. ${CONFIRM_RULE}`,
      inputSchema: {
        order_id: z.string().max(20).optional().describe("Order id such as ORD-1001. Required on the first call."),
        confirm_token: z.string().max(100).optional().describe("Token from the pending action. Second call only."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    ({ order_id, confirm_token }) => {
      if (confirm_token) {
        const done = store.commit("cancel_order", confirm_token, { orderId: order_id });
        return done.ok && done.kind === "order_cancelled"
          ? reply(done.message, { kind: "order_cancelled", message: done.message, order: done.order })
          : failure(done.ok ? "Unexpected result." : done.error);
      }
      if (!order_id) return failure("order_id is required.");
      const staged = store.stageCancelOrder(order_id);
      return staged.ok ? pendingReply(staged.pending) : failure(staged.error);
    },
  );

  return server;
}
