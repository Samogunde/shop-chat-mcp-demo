import type { ToolData } from "../../shared/protocol.js";

/**
 * The seam where a real language model plugs in.
 *
 * The chat service hands an engine the conversation so far and a ToolGateway.
 * The engine decides which tools to call and returns the text to show.
 * It never needs to know about HTTP, sessions or MCP transports.
 */
export interface ChatEngine {
  /** Shown in the UI so visitors know what is answering. */
  readonly name: string;
  reply(history: ChatMessage[], tools: ToolGateway): Promise<string>;
}

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
}

/** The engine's view of the MCP server. */
export interface ToolGateway {
  listTools(): Promise<ToolDescriptor[]>;
  callTool(name: string, args: Record<string, unknown>): Promise<ToolOutcome>;
}

export interface ToolDescriptor {
  name: string;
  description: string;
  /** JSON Schema of the tool's arguments, as the MCP server reports it. */
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
}

export interface ToolOutcome {
  isError: boolean;
  /** Plain text for a model to read. */
  text: string;
  /** The tool's structuredContent, for code that wants typed data. */
  data?: ToolData;
}
