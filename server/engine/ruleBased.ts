import type { Category } from "../../shared/protocol.js";
import type { ChatEngine, ChatMessage, ToolGateway, ToolOutcome } from "./types.js";

/**
 * A small rule-based stand-in for a language model. It is NOT an AI model.
 * It reads the last message with regular expressions and maps it to MCP tool calls.
 * Swap it for a real model by implementing ChatEngine (see the README).
 */

const HELP =
  "I'm a small rule-based demo assistant, not an AI model. Try:\n" +
  "• “show me lamps” or “what's under $20?”\n" +
  "• “status of ORD-1001”\n" +
  "• “add 2 stoneware mugs to my cart”\n" +
  "• “cancel order ORD-1004”\n" +
  "Anything that changes data will ask you to confirm first.";

const STOP = new Set(
  ("a an and any are can could cart basket bag buy cheaper do for get have i im in is it item items like list look looking me my need of on or please product products purchase put search sell show some than that the there this to " +
    "under below less up max maximum want what whats with would you your add find browse catalog catalogue take ill order orders status track where check cancel dollar dollars usd all everything").split(" "),
);

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

const CATEGORY_WORDS: Record<string, Category> = {
  kitchen: "kitchen",
  home: "home",
  office: "office",
  outdoor: "outdoor",
  outdoors: "outdoor",
  accessories: "accessories",
  accessory: "accessories",
};

const PRICE_PHRASE = /(?:under|below|less than|cheaper than|up to|max(?:imum)?|at most|<=?)\s*\$?\s*(\d+(?:\.\d+)?)/i;

function contentWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w) && !(w in NUMBER_WORDS) && !/^\d+$/.test(w));
}

function pendingReply(out: ToolOutcome): string | undefined {
  return out.data?.kind === "pending_confirmation"
    ? `I've prepared this, but nothing has changed yet:\n${out.data.pending.summary}.\nPress Confirm below to go ahead, or Cancel to drop it.`
    : undefined;
}

export class RuleBasedEngine implements ChatEngine {
  readonly name = "Rule-based stub (no AI model)";

  async reply(history: ChatMessage[], tools: ToolGateway): Promise<string> {
    const message = [...history].reverse().find((m) => m.role === "user")?.text.trim() ?? "";
    const lower = message.toLowerCase();
    const orderId = message.match(/\bORD-\d{3,6}\b/i)?.[0].toUpperCase();
    const productId = message.match(/\bP-\d{3}\b/i)?.[0].toUpperCase();

    if (!message || /^(hi|hello|hey|help|\?|what can you do)\b/.test(lower)) return HELP;

    if (/^(yes|yep|confirm|confirmed|ok|okay|sure|do it|go ahead|no|cancel that)[.!\s]*$/.test(lower)) {
      return "I can't approve changes for you. Use the Confirm or Cancel buttons on the pending action card.";
    }
    if (/\bcancel\b/.test(lower)) return this.cancelOrder(tools, orderId);
    if (/\b(add|buy|purchase|put)\b/.test(lower) || /\bi('ll| will) take\b/.test(lower)) {
      return this.addToCart(tools, message, productId);
    }
    if (orderId || /\b(track|where is my|status of my|my order|order status|delivery status)\b/.test(lower)) {
      return this.orderStatus(tools, orderId);
    }
    const looksLikeSearch =
      /\b(show|find|search|list|browse|looking|do you (have|sell)|what do you (sell|have)|what('s| is) (cheap|under|below)|any|products?|catalogu?e|everything|cheap|under|below)\b/.test(lower) ||
      PRICE_PHRASE.test(lower);
    if (looksLikeSearch) return this.search(tools, message);

    // A short message that is just a noun ("mugs", "lamp") is treated as a search.
    if (message.split(/\s+/).length <= 4 && contentWords(message).length > 0) {
      const found = await this.search(tools, message, true);
      if (found) return found;
    }
    return `I didn't understand that.\n\n${HELP}`;
  }

  private async search(tools: ToolGateway, message: string, quietIfEmpty = false): Promise<string> {
    const args: Record<string, unknown> = {};
    const price = message.match(PRICE_PHRASE);
    if (price) args.max_price = Number(price[1]);
    const words = contentWords(message.replace(PRICE_PHRASE, " "));
    const category = words.map((w) => CATEGORY_WORDS[w]).find(Boolean);
    if (category) args.category = category;
    const query = words.filter((w) => !(w in CATEGORY_WORDS)).join(" ");
    if (query) args.query = query;

    const out = await tools.callTool("search_products", args);
    if (out.isError) return out.text;
    const count = out.data?.kind === "products" ? out.data.count : 0;
    if (count === 0) {
      return quietIfEmpty ? "" : "I couldn't find any products like that. Try a broader word, or say “show everything”.";
    }
    const filters = [query && `“${query}”`, category && `in ${category}`, price && `under $${price[1]}`].filter(Boolean).join(" ");
    return `I found ${count} product${count === 1 ? "" : "s"}${filters ? ` for ${filters}` : ""}. You can say “add 1 of P-107 to my cart”.`;
  }

  private async orderStatus(tools: ToolGateway, orderId?: string): Promise<string> {
    if (!orderId) return "Which order? Give me an id like ORD-1001 (the demo has ORD-1001 to ORD-1005).";
    const out = await tools.callTool("get_order_status", { order_id: orderId });
    return out.isError ? out.text : `Here is ${orderId}.`;
  }

  private async cancelOrder(tools: ToolGateway, orderId?: string): Promise<string> {
    if (!orderId) return "Which order should I cancel? Give me an id like ORD-1004.";
    const out = await tools.callTool("cancel_order", { order_id: orderId });
    return pendingReply(out) ?? out.text;
  }

  private async addToCart(tools: ToolGateway, message: string, productId?: string): Promise<string> {
    const stripped = message.replace(/\b(?:P|ORD)-\d+\b/gi, " ");
    const digits = stripped.match(/\b(\d{1,2})\b/);
    const word = stripped.toLowerCase().split(/\W+/).find((w) => w in NUMBER_WORDS);
    const quantity = digits ? Number(digits[1]) : word ? NUMBER_WORDS[word] : 1;

    let id = productId;
    if (!id) {
      const query = contentWords(stripped).join(" ");
      if (!query) return "Which product would you like? Name it or give an id like P-107.";
      const found = await tools.callTool("search_products", { query });
      if (found.data?.kind !== "products" || found.data.count === 0) return `I couldn't find a product matching “${query}”.`;
      if (found.data.count > 1) {
        const names = found.data.products.map((p) => `${p.name} (${p.id})`).join(", ");
        return `Several products match: ${names}. Which one? You can use its id, for example “add ${found.data.products[0]!.id} to my cart”.`;
      }
      id = found.data.products[0]!.id;
    }

    const out = await tools.callTool("add_to_cart", { product_id: id, quantity });
    return pendingReply(out) ?? out.text;
  }
}
