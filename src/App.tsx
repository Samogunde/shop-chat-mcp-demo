import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { CartSummary, ChatResponse, PendingAction, Product, ToolTrace } from "../shared/protocol";
import { resetDemo, sendDecision, sendMessage } from "./api";
import { AboutPanel, CartPanel } from "./components/Drawer";
import { OrderCard } from "./components/OrderCard";
import { PendingCard, type PendingState } from "./components/PendingCard";
import { ProductGrid } from "./components/ProductGrid";
import { ToolTraces } from "./components/ToolTraces";
import { money } from "./format";

interface ChatItem {
  id: number;
  role: "user" | "assistant";
  text: string;
  tone?: "error";
  toolCalls: ToolTrace[];
  pending: PendingAction[];
}

const WELCOME =
  "Hi! I'm a demo shop assistant. I'm a small rule-based stub, not an AI model, so I understand a handful of phrases.\n" +
  "I can search products, check an order, add to your cart, and cancel an order. Anything that changes data asks you to confirm first.";

const SUGGESTIONS = ["Show me lamps", "What's under $20?", "Status of ORD-1001", "Add 2 stoneware mugs", "Cancel order ORD-1004"];

const EMPTY_CART: CartSummary = { items: [], itemCount: 0, total: 0 };

let nextId = 1;
const welcome = (): ChatItem => ({ id: nextId++, role: "assistant", text: WELCOME, toolCalls: [], pending: [] });

type Panel = "cart" | "about" | null;

export function App() {
  const [items, setItems] = useState<ChatItem[]>(() => [welcome()]);
  const [pendingState, setPendingState] = useState<Record<string, PendingState>>({});
  const [cart, setCart] = useState<CartSummary>(EMPTY_CART);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [items, busy]);

  const addAssistant = useCallback((res: Pick<ChatResponse, "reply" | "toolCalls" | "pending">, tone?: "error") => {
    setItems((prev) => [...prev, { id: nextId++, role: "assistant", text: res.reply, tone, toolCalls: res.toolCalls, pending: res.pending }]);
    setPendingState((prev) => ({ ...prev, ...Object.fromEntries(res.pending.map((p) => [p.token, "waiting" as const])) }));
  }, []);

  const send = useCallback(
    async (text: string) => {
      const message = text.trim();
      if (!message || busy) return;
      setItems((prev) => [...prev, { id: nextId++, role: "user", text: message, toolCalls: [], pending: [] }]);
      setDraft("");
      setBusy(true);
      try {
        const res = await sendMessage(message);
        addAssistant(res);
        setCart(res.cart);
      } catch (err) {
        addAssistant({ reply: err instanceof Error ? err.message : "Something went wrong.", toolCalls: [], pending: [] }, "error");
      } finally {
        setBusy(false);
        inputRef.current?.focus({ preventScroll: true });
      }
    },
    [busy, addAssistant],
  );

  const decide = useCallback(
    async (token: string, decision: "confirm" | "cancel") => {
      setPendingState((prev) => ({ ...prev, [token]: "working" }));
      try {
        const res = await sendDecision(token, decision);
        const resolved: PendingState = res.outcome === "confirmed" ? "confirmed" : res.outcome === "cancelled" ? "cancelled" : res.outcome === "failed" ? "failed" : "expired";
        setPendingState((prev) => ({ ...prev, [token]: resolved }));
        addAssistant(res, res.outcome === "failed" || res.outcome === "expired" ? "error" : undefined);
        setCart(res.cart);
      } catch (err) {
        setPendingState((prev) => ({ ...prev, [token]: "waiting" }));
        addAssistant({ reply: err instanceof Error ? err.message : "Something went wrong.", toolCalls: [], pending: [] }, "error");
      }
    },
    [addAssistant],
  );

  async function reset() {
    try {
      await resetDemo();
    } catch {
      /* the server may have restarted; a fresh session is created on the next message anyway */
    }
    setItems([welcome()]);
    setPendingState({});
    setCart(EMPTY_CART);
    setPanel(null);
  }

  const togglePanel = (p: Exclude<Panel, null>) => setPanel((cur) => (cur === p ? null : p));
  const askToAdd = (p: Product) => void send(`Add 1 of ${p.id} to my cart`);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void send(draft);
  }

  return (
    <div className="app">
      <header className="app-header">
        <div className="brand">
          <h1 className="brand-title">Shop Chat</h1>
          <p className="brand-sub">MCP demo · fake data · no AI model</p>
        </div>
        <nav className="header-actions" aria-label="Demo controls">
          <button type="button" className="btn btn-ghost" aria-expanded={panel === "cart"} onClick={() => togglePanel("cart")}>
            Cart{cart.itemCount > 0 ? ` (${cart.itemCount})` : ""}
          </button>
          <button type="button" className="btn btn-ghost" aria-expanded={panel === "about"} onClick={() => togglePanel("about")}>
            About
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => void reset()}>
            Reset
          </button>
        </nav>
      </header>

      {panel === "cart" ? <CartPanel cart={cart} /> : null}
      {panel === "about" ? <AboutPanel /> : null}

      <main className="log" role="log" aria-live="polite" aria-label="Conversation">
        {items.map((item) => (
          <article key={item.id} className={`msg msg-${item.role}`}>
            <p className={item.tone === "error" ? "bubble bubble-error" : "bubble"}>{item.text}</p>
            {/* Only the last tool call of a reply gets a card. Earlier ones were lookups along the way. */}
            {(() => {
              const last = item.toolCalls.at(-1);
              const d = last?.data;
              if (!last || !d) return null;
              if (d.kind === "products" && d.count > 0) return <ProductGrid products={d.products} disabled={busy} onAdd={askToAdd} />;
              if (d.kind === "order" || d.kind === "order_cancelled") return <OrderCard order={d.order} />;
              return null;
            })()}
            {item.pending.map((p) => (
              <PendingCard key={p.token} pending={p} state={pendingState[p.token] ?? "waiting"} onDecide={(token, d) => void decide(token, d)} />
            ))}
            <ToolTraces traces={item.toolCalls} />
          </article>
        ))}
        {busy ? (
          <p className="typing" role="status">
            <span className="visually-hidden">Assistant is working</span>
            <span aria-hidden="true">•••</span>
          </p>
        ) : null}
        <div ref={endRef} />
      </main>

      <footer className="composer">
        <div className="chips" aria-label="Try one of these">
          {SUGGESTIONS.map((s) => (
            <button key={s} type="button" className="chip" disabled={busy} onClick={() => void send(s)}>
              {s}
            </button>
          ))}
        </div>
        <form className="composer-form" onSubmit={onSubmit}>
          <label className="visually-hidden" htmlFor="message">
            Message
          </label>
          <input
            id="message"
            ref={inputRef}
            className="input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Ask about products or orders…"
            maxLength={500}
            autoComplete="off"
            enterKeyHint="send"
          />
          <button type="submit" className="btn btn-primary" disabled={busy || draft.trim() === ""}>
            Send
          </button>
        </form>
        {cart.itemCount > 0 ? <p className="visually-hidden">Cart total {money(cart.total)}</p> : null}
      </footer>
    </div>
  );
}
