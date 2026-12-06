import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ToolData } from "../shared/protocol.js";
import { createShopServer } from "./shopServer.js";
import { CONFIRM_TTL_MS, ShopStore } from "./store.js";

// These tests talk to the real MCP server through a real MCP client (in-memory transport).

let clock = 0;
let store: ShopStore;
let client: Client;

async function call(name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  return { isError: result.isError === true, data: result.structuredContent as ToolData | undefined };
}

function tokenFrom(data: ToolData | undefined): string {
  if (data?.kind !== "pending_confirmation") throw new Error(`expected a pending action, got ${data?.kind}`);
  return data.pending.token;
}

beforeEach(async () => {
  clock = 1_000_000;
  store = new ShopStore(() => clock);
  const server = createShopServer(store);
  client = new Client({ name: "test", version: "0.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
});

afterEach(async () => {
  await client.close();
});

describe("tool list", () => {
  it("exposes the four tools and marks the read-only ones", async () => {
    const { tools } = await client.listTools();
    const byName = Object.fromEntries(tools.map((t) => [t.name, t.annotations?.readOnlyHint === true]));
    expect(byName).toEqual({ search_products: true, get_order_status: true, add_to_cart: false, cancel_order: false });
  });
});

describe("read-only tools", () => {
  it("never return a pending action and never change data", async () => {
    const search = await call("search_products", { query: "lamp" });
    const status = await call("get_order_status", { order_id: "ORD-1001" });
    expect(search.data?.kind).toBe("products");
    expect(status.data?.kind).toBe("order");
    expect(store.cartSummary().itemCount).toBe(0);
    expect(store.getOrder("ORD-1001")?.status).toBe("processing");
  });
});

describe("add_to_cart", () => {
  it("first call returns a pending action with a token and leaves the cart empty", async () => {
    const first = await call("add_to_cart", { product_id: "P-107", quantity: 2 });
    expect(first.isError).toBe(false);
    expect(first.data?.kind).toBe("pending_confirmation");
    expect(tokenFrom(first.data)).toMatch(/^cfm_[0-9a-f]{24}$/);
    expect(store.cartSummary().itemCount).toBe(0);
  });

  it("second call with the token changes the cart", async () => {
    const token = tokenFrom((await call("add_to_cart", { product_id: "P-107", quantity: 2 })).data);
    const second = await call("add_to_cart", { confirm_token: token });
    expect(second.data?.kind).toBe("cart_updated");
    expect(store.cartSummary()).toMatchObject({ itemCount: 2, total: 68 });
  });

  it("a token works only once", async () => {
    const token = tokenFrom((await call("add_to_cart", { product_id: "P-108" })).data);
    expect((await call("add_to_cart", { confirm_token: token })).isError).toBe(false);
    const replay = await call("add_to_cart", { confirm_token: token });
    expect(replay.isError).toBe(true);
    expect(store.cartSummary().itemCount).toBe(1);
  });

  it("an unknown token is rejected and changes nothing", async () => {
    const result = await call("add_to_cart", { confirm_token: "cfm_doesnotexist" });
    expect(result.isError).toBe(true);
    expect(store.cartSummary().itemCount).toBe(0);
  });

  it("an expired token is rejected", async () => {
    const token = tokenFrom((await call("add_to_cart", { product_id: "P-108" })).data);
    clock += CONFIRM_TTL_MS + 1;
    const result = await call("add_to_cart", { confirm_token: token });
    expect(result.isError).toBe(true);
    expect(store.cartSummary().itemCount).toBe(0);
  });

  it("refuses a second call whose arguments differ from the pending action", async () => {
    const token = tokenFrom((await call("add_to_cart", { product_id: "P-108", quantity: 1 })).data);
    const sneaky = await call("add_to_cart", { confirm_token: token, product_id: "P-108", quantity: 9 });
    expect(sneaky.isError).toBe(true);
    expect(store.cartSummary().itemCount).toBe(0);
  });

  it("does not issue a token for an unknown product", async () => {
    const result = await call("add_to_cart", { product_id: "P-999" });
    expect(result.isError).toBe(true);
    expect(result.data?.kind).toBe("error");
  });

  it("does not issue a token for more than is in stock", async () => {
    // P-111 has 10 in stock. Put 6 in the cart, then ask for 6 more.
    const six = tokenFrom((await call("add_to_cart", { product_id: "P-111", quantity: 6 })).data);
    await call("add_to_cart", { confirm_token: six });
    const result = await call("add_to_cart", { product_id: "P-111", quantity: 6 });
    expect(result.isError).toBe(true);
    expect(result.data?.kind).toBe("error");
  });
});

describe("cancel_order", () => {
  it("only cancels after the token comes back", async () => {
    const first = await call("cancel_order", { order_id: "ORD-1004" });
    expect(first.data?.kind).toBe("pending_confirmation");
    expect(store.getOrder("ORD-1004")?.status).toBe("processing");

    const second = await call("cancel_order", { confirm_token: tokenFrom(first.data) });
    expect(second.data?.kind).toBe("order_cancelled");
    expect(store.getOrder("ORD-1004")?.status).toBe("cancelled");
  });

  it("does not offer to cancel an order that has already shipped", async () => {
    const result = await call("cancel_order", { order_id: "ORD-1002" });
    expect(result.isError).toBe(true);
    expect(result.data?.kind).toBe("error");
    expect(store.getOrder("ORD-1002")?.status).toBe("shipped");
  });

  it("a token from add_to_cart cannot be used to cancel an order", async () => {
    const token = tokenFrom((await call("add_to_cart", { product_id: "P-108" })).data);
    const result = await call("cancel_order", { confirm_token: token });
    expect(result.isError).toBe(true);
    expect(store.getOrder("ORD-1001")?.status).toBe("processing");
  });
});

describe("discarding", () => {
  it("a discarded token (the visitor pressed Cancel) no longer works", async () => {
    const token = tokenFrom((await call("cancel_order", { order_id: "ORD-1001" })).data);
    store.discard(token);
    const result = await call("cancel_order", { confirm_token: token });
    expect(result.isError).toBe(true);
    expect(store.getOrder("ORD-1001")?.status).toBe("processing");
  });
});
