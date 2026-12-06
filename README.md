# shop-chat-mcp-demo

A small demo of a chat UI that talks to a Node.js [MCP](https://modelcontextprotocol.io) server with tools, where **any tool that changes data asks the visitor to confirm first**.

- **Frontend:** React + Vite + TypeScript. Mobile-friendly. Styled with CSS variables as design tokens.
- **Backend:** Node.js + Express + the official [`@modelcontextprotocol/sdk`](https://www.npmjs.com/package/@modelcontextprotocol/sdk) (TypeScript).
- **Data:** a fake shop with 12 neutral products and 5 orders, in JSON files.

## The chat is a rule-based stub, not an AI model

To be plain about it: **no language model and no paid API is involved.** The "assistant" is a small set of regular-expression rules (`server/engine/ruleBased.ts`) that map what you type to MCP tool calls. It understands a handful of phrases and nothing else. The UI says so too.

It sits behind a small interface, `ChatEngine` (`server/engine/types.ts`), so a real model can be plugged in later without touching the rest of the app. See [Plugging in a real model](#plugging-in-a-real-model).

## How it works

```
Browser (React)  ──HTTP /api──▶  Express  ──▶  ChatEngine (rule-based stub)
                                    │                   │
                                    │                   ▼  ToolGateway
                                    └────────▶  MCP Client ◀──▶ MCP Server (the 4 tools)
                                                (in-memory transport, one pair per visitor)
```

Each visitor (browser tab) gets their own private copy of the shop data, their own MCP server and their own MCP client. Nobody can change anyone else's data. Press **Reset** to start over. Idle sessions are dropped after 30 minutes.

### The tools

| Tool | Changes data? | What it does |
| --- | --- | --- |
| `search_products` | No (read only) | Search by text, category or max price |
| `get_order_status` | No (read only) | Look up an order such as `ORD-1001` |
| `add_to_cart` | **Yes** | Add a product to the cart |
| `cancel_order` | **Yes** | Cancel an order that is still processing |

### The confirm flow

The two tools that change data work in two steps:

1. **First call** with the arguments, for example `add_to_cart({ product_id: "P-107", quantity: 2 })`. Nothing changes. The tool returns a *pending action*: a summary, an expiry time and a `confirm_token`.
2. **Second call** with only that token, `add_to_cart({ confirm_token: "cfm_…" })`. Now it runs.

In the chat, the pending action appears as a card with **Confirm** and **Cancel** buttons. Confirm makes the second call. Cancel throws the token away.

Rules the server enforces (all covered by tests):

- A token works **once**, and expires after **5 minutes**.
- A token only works for the **tool that issued it**.
- The arguments are fixed by the first call. A second call that tries to change them is refused.
- Impossible requests (unknown product, not enough stock, cancelling an order that already shipped) never get a token.

The chat service adds one more guard: the **engine cannot confirm**. Any tool call from the engine that carries a `confirm_token` is blocked, so a model can never approve its own request. Only the visitor's button press can, and it goes straight to the MCP server without passing through the engine.

## Run it

You need Node.js 20 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:5173. This starts the API on port 8787 and Vite on 5173, which proxies `/api` to the API.

Things to try:

- `Show me lamps` · `What's under $20?` · `Show everything`
- `Status of ORD-1001` (try ORD-1001 to ORD-1005)
- `Add 2 stoneware mugs to my cart`, then press **Confirm**
- `Cancel order ORD-1004`, then press **Confirm** or **Cancel**
- `Cancel order ORD-1002` (already shipped, so it is refused)

Open "MCP tool call" under any reply to see the exact arguments and result.

### Production build

```bash
npm run build   # type-checks, builds the web app to dist/, compiles the server to dist-server/
npm start       # serves the API and the built web app on http://localhost:8787
```

### Use the MCP server on its own

The shop server also runs over stdio, so any MCP client can use it:

```bash
npm run mcp:stdio
# or, to poke at it in a browser:
npx @modelcontextprotocol/inspector npm run mcp:stdio
```

## Plugging in a real model

An engine receives the chat history and a `ToolGateway` (list tools, call a tool) and returns the reply text:

```ts
// server/engine/types.ts
interface ChatEngine {
  readonly name: string;
  reply(history: ChatMessage[], tools: ToolGateway): Promise<string>;
}
```

To use a real model:

1. Write a class that implements `ChatEngine`. In `reply`, call `tools.listTools()` and give those tools (name, description, `inputSchema`) to your model API. When the model asks for a tool, run it with `tools.callTool(name, args)` and send the result back, until the model gives a final answer. Return that text.
2. Return your class from `createEngine()` in `server/engine/index.ts`.

Nothing else changes. The UI draws product cards, order cards and Confirm/Cancel buttons from the tool results, not from the engine's text. The confirm guard still applies, and the `confirm_token` stays out of the model's reach. This repo does not include a model-backed engine, so that part is untested.

## Deploy

The Node server serves both the API and the built web app, so it deploys as a single service on any Node host (Render, Railway, Fly.io, a VPS, a container platform). I have not deployed it from here, so treat these as the settings to use:

| Setting | Value |
| --- | --- |
| Build command | `npm ci && npm run build` |
| Start command | `npm start` |
| Node version | 20 or newer |
| Port | Read from `PORT` (default 8787) |
| Health check | `GET /api/health` |

Environment variables (all optional):

- `PORT`: port to listen on.
- `TRUST_PROXY`: set to `1` when running behind one reverse proxy (most hosts), so the per-IP rate limit sees the visitor's address and not the proxy's.
- `WEB_DIR`: path to the built web app, if you move it.

Notes for a public deployment:

- State lives **in memory**. Run **one instance**, and expect sessions to reset on restart. That is fine for a demo, and it keeps the project free of databases.
- The API is rate limited (120 requests per minute per address) and capped at 200 live sessions.
- There are no secrets and no API keys anywhere in this project.

## Quality checks

```bash
npm run lint        # ESLint
npm run typecheck   # TypeScript for the app, the server and the tests
npm test            # Vitest
npm run build
```

The tests (`server/*.test.ts`) use a real MCP client against the real MCP server. They cover: a first call never changes data; the token executes once; unknown, expired, mismatched and wrong-tool tokens are rejected; the engine cannot confirm; Confirm and Cancel through the chat service and the HTTP API; and session isolation.

## Project layout

```
shared/protocol.ts      Types shared by server and browser
server/
  data/                 products.json, orders.json (fake data)
  store.ts              Shop data and the two-step confirm logic
  shopServer.ts         The MCP server: the four tools
  engine/               ChatEngine interface and the rule-based stub
  chat.ts               Runs a turn, records tool calls, guards confirm tokens
  sessions.ts           One shop + MCP server + MCP client per visitor
  app.ts, index.ts      Express API and static hosting
  stdio.ts              Run the MCP server on its own over stdio
src/                    React app
  styles/tokens.css     Design tokens (colours, type, space, radii), light and dark
  styles/app.css        Styles, using only the tokens
```

## License

MIT
