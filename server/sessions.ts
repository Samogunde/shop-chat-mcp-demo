import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ChatMessage } from "./engine/types.js";
import { McpGateway } from "./mcpGateway.js";
import { createShopServer } from "./shopServer.js";
import { ShopStore } from "./store.js";

/** One visitor: their own shop data, their own MCP server and client, and their chat history. */
export interface Session {
  id: string;
  store: ShopStore;
  server: McpServer;
  client: Client;
  gateway: McpGateway;
  history: ChatMessage[];
}

export const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

interface SessionManagerOptions {
  maxSessions?: number;
  idleMs?: number;
}

async function createSession(id: string): Promise<Session> {
  const store = new ShopStore();
  const server = createShopServer(store);
  const client = new Client({ name: "shop-chat-web", version: "1.0.0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return { id, store, server, client, gateway: new McpGateway(client), history: [] };
}

async function closeSession(session: Session) {
  await session.client.close().catch(() => undefined);
  await session.server.close().catch(() => undefined);
}

/**
 * Keeps sessions in memory. Idle ones are dropped, and the oldest is evicted when the
 * cap is reached, so a public demo cannot grow without bound.
 */
export class SessionManager {
  private sessions = new Map<string, { session: Promise<Session>; lastUsed: number }>();
  private maxSessions: number;
  private idleMs: number;
  private timer?: NodeJS.Timeout;

  constructor({ maxSessions = 200, idleMs = 30 * 60 * 1000 }: SessionManagerOptions = {}) {
    this.maxSessions = maxSessions;
    this.idleMs = idleMs;
    this.timer = setInterval(() => void this.sweep(), 60_000);
    this.timer.unref();
  }

  get size() {
    return this.sessions.size;
  }

  async get(id: string): Promise<Session> {
    const existing = this.sessions.get(id);
    if (existing) {
      existing.lastUsed = Date.now();
      return existing.session;
    }
    if (this.sessions.size >= this.maxSessions) await this.evictOldest();
    const entry = { session: createSession(id), lastUsed: Date.now() };
    this.sessions.set(id, entry);
    return entry.session;
  }

  /** Start the visitor over with fresh shop data. */
  async reset(id: string): Promise<Session> {
    const existing = this.sessions.get(id);
    this.sessions.delete(id);
    if (existing) await closeSession(await existing.session);
    return this.get(id);
  }

  async sweep(now = Date.now()) {
    for (const [id, entry] of this.sessions) {
      if (now - entry.lastUsed > this.idleMs) {
        this.sessions.delete(id);
        await closeSession(await entry.session);
      }
    }
  }

  async close() {
    if (this.timer) clearInterval(this.timer);
    const all = [...this.sessions.values()];
    this.sessions.clear();
    await Promise.all(all.map(async (e) => closeSession(await e.session)));
  }

  private async evictOldest() {
    let oldest: [string, number] | undefined;
    for (const [id, e] of this.sessions) if (!oldest || e.lastUsed < oldest[1]) oldest = [id, e.lastUsed];
    if (!oldest) return;
    const entry = this.sessions.get(oldest[0]);
    this.sessions.delete(oldest[0]);
    if (entry) await closeSession(await entry.session);
  }
}
