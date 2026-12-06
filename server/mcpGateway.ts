import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { ToolData } from "../shared/protocol.js";
import type { ToolDescriptor, ToolGateway, ToolOutcome } from "./engine/types.js";

/** Adapts a connected MCP Client to the small ToolGateway interface engines use. */
export class McpGateway implements ToolGateway {
  constructor(private client: Client) {}

  async listTools(): Promise<ToolDescriptor[]> {
    const { tools } = await this.client.listTools();
    return tools.map((t) => ({
      name: t.name,
      description: t.description ?? "",
      inputSchema: t.inputSchema as Record<string, unknown>,
      readOnly: t.annotations?.readOnlyHint === true,
    }));
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
    try {
      const result = await this.client.callTool({ name, arguments: args });
      const content = Array.isArray(result.content) ? result.content : [];
      const text = content
        .filter((c): c is { type: "text"; text: string } => c.type === "text" && typeof c.text === "string")
        .map((c) => c.text)
        .join("\n");
      return { isError: result.isError === true, text, data: result.structuredContent as ToolData | undefined };
    } catch (err) {
      return { isError: true, text: err instanceof Error ? err.message : String(err) };
    }
  }
}
