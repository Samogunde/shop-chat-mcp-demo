import type { ChatEngine } from "./types.js";
import { RuleBasedEngine } from "./ruleBased.js";

/**
 * Chooses the engine that answers chat messages.
 * Today that is always the rule-based stub. To use a real model, return your own
 * ChatEngine here (for example one that calls an LLM API with the tools from `listTools()`).
 */
export function createEngine(): ChatEngine {
  return new RuleBasedEngine();
}

export type { ChatEngine, ChatMessage, ToolGateway, ToolDescriptor, ToolOutcome } from "./types.js";
