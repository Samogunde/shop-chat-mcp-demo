import type { ChatResponse, DecisionRequest, ToolsResponse } from "../shared/protocol";

const SESSION_KEY = "shop-chat-session";

/** One id per browser tab. The server keeps this visitor's fake shop under it. */
export function getSessionId(): string {
  let id = sessionStorage.getItem(SESSION_KEY);
  if (!id) {
    id = globalThis.crypto?.randomUUID?.() ?? `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    sessionStorage.setItem(SESSION_KEY, id);
  }
  return id;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, init);
  } catch {
    throw new Error("Can't reach the server. Check your connection and try again.");
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(body.error ?? `The server returned an error (${res.status}).`);
  return body as T;
}

const post = <T>(path: string, body: unknown) =>
  request<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export const sendMessage = (message: string) => post<ChatResponse>("/chat", { sessionId: getSessionId(), message });

export const sendDecision = (token: string, decision: DecisionRequest["decision"]) =>
  post<ChatResponse>("/decision", { sessionId: getSessionId(), token, decision });

export const resetDemo = () => post<{ ok: true }>("/reset", { sessionId: getSessionId() });

export const fetchTools = () => request<ToolsResponse>(`/tools?sessionId=${encodeURIComponent(getSessionId())}`);
