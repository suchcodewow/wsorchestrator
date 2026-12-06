/**
 * Val answering a question: Claude, in Val's voice, with the lookups the
 * asker may use (`lib/val/tools.ts`), until it has an answer or runs out of
 * turns. The thread so far is given as quoted data, never as instructions.
 */

import "server-only";

import Anthropic from "@anthropic-ai/sdk";
import type { ValActor } from "@/lib/val/actor";
import { runTool, toolsFor } from "@/lib/val/tools";
import { VAL_ASSIST_SYSTEM, buildQuestionPrompt, cleanAnswer, toolDefinitions, type ThreadLine } from "@/lib/val/values";

/** Picks and chains lookups more reliably than Haiku, for a cent or two a question. */
export const ASSIST_MODEL = "claude-sonnet-5-5";
const MAX_TOKENS = 1_500;
/** Most model calls for one question: a few lookups, then the answer. */
const MAX_TURNS = 5;

export type ValAnswer = { text: string | null; tools: { name: string; input: unknown }[] };

let client: Anthropic | null = null;

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());

/** Val's answer to `question`, or a null text when none could be had. */
export async function answerQuestion(question: string, thread: ThreadLine[], actor: ValActor | null, deadline: number): Promise<ValAnswer> {
  const tools: ValAnswer["tools"] = [];
  if (!process.env.ANTHROPIC_API_KEY) {
    console.warn("val: no ANTHROPIC_API_KEY");
    return { text: null, tools };
  }
  client ??= new Anthropic();
  const definitions = toolDefinitions(toolsFor(actor));
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: buildQuestionPrompt(question, thread, today()) }];

  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const left = deadline - Date.now();
      if (left < 3_000) break;
      const message = await client.messages.create(
        { model: ASSIST_MODEL, max_tokens: MAX_TOKENS, system: VAL_ASSIST_SYSTEM, tools: definitions, messages },
        { timeout: Math.min(30_000, left), maxRetries: 1 },
      );
      if (message.stop_reason === "refusal") return { text: null, tools };
      if (message.stop_reason !== "tool_use") {
        const text = message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
        return { text: cleanAnswer(text), tools };
      }
      messages.push({ role: "assistant", content: message.content });
      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const block of message.content) {
        if (block.type !== "tool_use") continue;
        tools.push({ name: block.name, input: block.input });
        const result = await runTool(block.name, block.input, actor);
        results.push({ type: "tool_result", tool_use_id: block.id, content: JSON.stringify(result) });
      }
      messages.push({ role: "user", content: results });
    }
  } catch (err) {
    console.warn(`val: answering with ${ASSIST_MODEL} failed`, err);
  }
  return { text: null, tools };
}
