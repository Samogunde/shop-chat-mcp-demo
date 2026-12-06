// Runs the shop MCP server on its own over stdio, so any MCP client can use it
// (for example `npx @modelcontextprotocol/inspector npm run mcp:stdio`).
// Never write to stdout here: stdout carries the protocol.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createShopServer } from "./shopServer.js";
import { ShopStore } from "./store.js";

const server = createShopServer(new ShopStore());
await server.connect(new StdioServerTransport());
console.error("shop MCP server running on stdio");
