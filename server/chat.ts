import { randomUUID } from "node:crypto";
import type {
  ChatResponse,
  PendingAction,
  ToolInfo,
  ToolsResponse,
  ToolTrace,
} from "../shared/protocol.js";
import type { ChatEngine, ToolGateway, ToolOutcome } from "./engine/types.js";
import type { Session } from "./sessions.js";

const MAX_HISTORY = 40;

const NEEDS_CONFIRMATION = new Set(["add_to_cart", "cancel_order"]);

/**
 * The gateway the engine gets. Two jobs:
 *  1. Record every tool call so the UI can show it.
 *  2. Refuse any call that carries a confirm_token. Only the visitor, through the
 *     Confirm button, may approve a change, so an engine (or a model) cannot do it.
 */
export function guardedGateway(inner: ToolGateway, traces: ToolTrace[]): ToolGateway {
  return {
    listTools: () => inner.listTools(),
    async callTool(name, args) {
      let outcome: ToolOutcome;
      if ("confirm_token" in args) {
        outcome = {
          isError: true,
          text: "Blocked: the assistant cannot confirm actions. The user approves changes with the Confirm button.",
        };
      } else {
        outcome = await inner.callTool(name, args);
      }
      traces.push(toTrace(name, args, outcome));
      return outcome;
    },
  };
}

function toTrace(name: string, args: Record<string, unknown>, outcome: ToolOutcome): ToolTrace {
  return { id: randomUUID(), name, args, isError: outcome.isError, text: outcome.text, data: outcome.data };
}

function remember(session: Session, role: "user" | "assistant", text: string) {
  session.history.push({ role, text });
  if (session.history.length > MAX_HISTORY) session.history.splice(0, session.history.length - MAX_HISTORY);
}

function pendingFrom(traces: ToolTrace[]): PendingAction[] {
  return traces.flatMap((t) => (t.data?.kind === "pending_confirmation" ? [t.data.pending] : []));
}

/** A visitor typed a message. */
export async function handleChat(session: Session, engine: ChatEngine, message: string): Promise<ChatResponse> {
  remember(session, "user", message);
  const traces: ToolTrace[] = [];
  let reply: string;
  try {
    reply = await engine.reply(session.history, guardedGateway(session.gateway, traces));
  } catch (err) {
    console.error("engine error:", err);
    reply = "Sorry, something went wrong while I was working on that.";
  }
  remember(session, "assistant", reply);
  return { reply, toolCalls: traces, pending: pendingFrom(traces), cart: session.store.cartSummary() };
}

/** A visitor pressed Confirm or Cancel on a pending action. The engine is not involved. */
export async function handleDecision(session: Session, token: string, decision: "confirm" | "cancel"): Promise<ChatResponse> {
  const cart = () => session.store.cartSummary();
  const pending = session.store.peekPending(token);

  if (!pending) {
    const reply = "That confirmation has expired or was already used. Ask again if you still want it.";
    return { reply, outcome: "expired", toolCalls: [], pending: [], cart: cart() };
  }

  if (decision === "cancel") {
    session.store.discard(token);
    const reply = "Cancelled. Nothing was changed.";
    remember(session, "assistant", `The user cancelled: ${pending.summary}.`);
    return { reply, outcome: "cancelled", toolCalls: [], pending: [], cart: cart() };
  }

  const args = { confirm_token: token };
  const outcome = await session.gateway.callTool(pending.tool, args);
  const trace = toTrace(pending.tool, args, outcome);
  const reply = outcome.isError ? outcome.text : outcome.data && "message" in outcome.data ? outcome.data.message : outcome.text;
  remember(session, "assistant", `The user confirmed: ${pending.summary}. Result: ${reply}`);
  return { reply, outcome: outcome.isError ? "failed" : "confirmed", toolCalls: [trace], pending: [], cart: cart() };
}

export async function describeTools(session: Session, engine: ChatEngine): Promise<ToolsResponse> {
  const tools: ToolInfo[] = (await session.gateway.listTools()).map((t) => ({
    name: t.name,
    description: t.description.split(". ")[0] ?? t.description,
    readOnly: t.readOnly,
    needsConfirmation: NEEDS_CONFIRMATION.has(t.name),
  }));
  return { engine: engine.name, tools };
}
