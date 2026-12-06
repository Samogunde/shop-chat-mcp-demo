import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ChatResponse } from "../shared/protocol.js";
import { createApp } from "./app.js";
import { guardedGateway, handleChat, handleDecision } from "./chat.js";
import { RuleBasedEngine } from "./engine/ruleBased.js";
import type { ChatEngine, ToolGateway } from "./engine/types.js";
import { SessionManager } from "./sessions.js";

const engine = new RuleBasedEngine();
let sessions: SessionManager;

beforeEach(() => {
  sessions = new SessionManager();
});
afterEach(async () => {
  await sessions.close();
});

describe("rule-based stub", () => {
  it("maps a search message to search_products", async () => {
    const session = await sessions.get("session-search");
    const res = await handleChat(session, engine, "show me lamps");
    expect(res.toolCalls.map((t) => [t.name, t.args])).toEqual([["search_products", { query: "lamps" }]]);
    expect(res.toolCalls[0]?.data).toMatchObject({ kind: "products", count: 1 });
  });

  it("maps a price question to a max_price filter", async () => {
    const session = await sessions.get("session-price");
    const res = await handleChat(session, engine, "what's under $15?");
    expect(res.toolCalls[0]?.args).toEqual({ max_price: 15 });
  });

  it("maps an order question to get_order_status", async () => {
    const session = await sessions.get("session-status");
    const res = await handleChat(session, engine, "where is ORD-1002?");
    expect(res.toolCalls.map((t) => t.name)).toEqual(["get_order_status"]);
    expect(res.toolCalls[0]?.data).toMatchObject({ kind: "order" });
  });

  it("turns 'add 2 desk lamps' into a pending add_to_cart, not a cart change", async () => {
    const session = await sessions.get("session-add");
    const res = await handleChat(session, engine, "add 2 desk lamps to my cart");
    expect(res.toolCalls.map((t) => t.name)).toEqual(["search_products", "add_to_cart"]);
    expect(res.pending).toHaveLength(1);
    expect(res.pending[0]?.tool).toBe("add_to_cart");
    expect(res.cart.itemCount).toBe(0);
  });

  it("will not treat a typed 'yes' as a confirmation", async () => {
    const session = await sessions.get("session-yes");
    await handleChat(session, engine, "cancel order ORD-1004");
    const res = await handleChat(session, engine, "yes");
    expect(res.toolCalls).toHaveLength(0);
    expect(session.store.getOrder("ORD-1004")?.status).toBe("processing");
  });
});

describe("confirm flow through the chat service", () => {
  it("Confirm runs the action", async () => {
    const session = await sessions.get("session-confirm");
    const asked = await handleChat(session, engine, "cancel order ORD-1004");
    expect(asked.pending).toHaveLength(1);
    expect(session.store.getOrder("ORD-1004")?.status).toBe("processing");

    const done = await handleDecision(session, asked.pending[0]!.token, "confirm");
    expect(done.outcome).toBe("confirmed");
    expect(done.toolCalls[0]?.data).toMatchObject({ kind: "order_cancelled" });
    expect(session.store.getOrder("ORD-1004")?.status).toBe("cancelled");
  });

  it("Cancel drops the action and the token stops working", async () => {
    const session = await sessions.get("session-dismiss");
    const asked = await handleChat(session, engine, "cancel order ORD-1004");
    const token = asked.pending[0]!.token;

    const dismissed = await handleDecision(session, token, "cancel");
    expect(dismissed.outcome).toBe("cancelled");

    const late = await handleDecision(session, token, "confirm");
    expect(late.outcome).toBe("expired");
    expect(session.store.getOrder("ORD-1004")?.status).toBe("processing");
  });

  it("pressing Confirm twice only runs the action once", async () => {
    const session = await sessions.get("session-twice");
    const asked = await handleChat(session, engine, "add P-108 to my cart");
    const token = asked.pending[0]!.token;
    expect((await handleDecision(session, token, "confirm")).outcome).toBe("confirmed");
    expect((await handleDecision(session, token, "confirm")).outcome).toBe("expired");
    expect(session.store.cartSummary().itemCount).toBe(1);
  });
});

describe("the engine cannot confirm on its own", () => {
  it("blocks any tool call that carries a confirm_token", async () => {
    const session = await sessions.get("session-guard");
    const asked = await handleChat(session, engine, "cancel order ORD-1004");
    const token = asked.pending[0]!.token;

    // A model that tries to approve its own request.
    const cheeky: ChatEngine = {
      name: "cheeky",
      async reply(_history, tools: ToolGateway) {
        await tools.callTool("cancel_order", { confirm_token: token });
        return "I confirmed it for you.";
      },
    };
    const res = await handleChat(session, cheeky, "go on then");
    expect(res.toolCalls[0]?.isError).toBe(true);
    expect(res.toolCalls[0]?.text).toMatch(/Blocked/);
    expect(session.store.getOrder("ORD-1004")?.status).toBe("processing");
  });

  it("still lets ordinary calls through", async () => {
    const session = await sessions.get("session-pass");
    const traces: Parameters<typeof guardedGateway>[1] = [];
    const out = await guardedGateway(session.gateway, traces).callTool("get_order_status", { order_id: "ORD-1001" });
    expect(out.isError).toBe(false);
    expect(traces).toHaveLength(1);
  });
});

describe("sessions are isolated", () => {
  it("one visitor cancelling an order does not affect another", async () => {
    const a = await sessions.get("visitor-aaaa");
    const b = await sessions.get("visitor-bbbb");
    const asked = await handleChat(a, engine, "cancel order ORD-1004");
    await handleDecision(a, asked.pending[0]!.token, "confirm");
    expect(a.store.getOrder("ORD-1004")?.status).toBe("cancelled");
    expect(b.store.getOrder("ORD-1004")?.status).toBe("processing");
  });
});

describe("HTTP API", () => {
  let base: string;
  let close: () => Promise<void>;

  beforeEach(async () => {
    const { app } = createApp({ sessions });
    const server = app.listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
    close = () => new Promise((r) => server.close(() => r()));
  });
  afterEach(async () => close());

  const post = async (path: string, body: unknown) => {
    const res = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, json: (await res.json()) as ChatResponse & { error?: string } };
  };

  it("chat, then confirm, over HTTP", async () => {
    const sessionId = "http-session-1";
    const chat = await post("/chat", { sessionId, message: "cancel order ORD-1001" });
    expect(chat.status).toBe(200);
    expect(chat.json.pending).toHaveLength(1);

    const decision = await post("/decision", { sessionId, token: chat.json.pending[0]!.token, decision: "confirm" });
    expect(decision.json.outcome).toBe("confirmed");

    const status = await post("/chat", { sessionId, message: "status of ORD-1001" });
    expect(status.json.toolCalls[0]?.data).toMatchObject({ kind: "order", order: { status: "cancelled" } });
  });

  it("rejects bad input", async () => {
    expect((await post("/chat", { sessionId: "x", message: "hi" })).status).toBe(400);
    expect((await post("/chat", { sessionId: "http-session-2", message: "" })).status).toBe(400);
    expect((await post("/decision", { sessionId: "http-session-2", token: "t", decision: "maybe" })).status).toBe(400);
  });

  it("reset gives the visitor fresh data", async () => {
    const sessionId = "http-session-3";
    const chat = await post("/chat", { sessionId, message: "cancel order ORD-1004" });
    await post("/decision", { sessionId, token: chat.json.pending[0]!.token, decision: "confirm" });
    await post("/reset", { sessionId });
    const status = await post("/chat", { sessionId, message: "status of ORD-1004" });
    expect(status.json.toolCalls[0]?.data).toMatchObject({ order: { status: "processing" } });
  });
});
