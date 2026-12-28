/**
 * Val answering a question: Claude, in Val's voice, with the lookups the
 * asker may use (`lib/val/tools.ts`), until it has an answer or runs out of
 * turns. The thread so far is given as quoted data, never as instructions.
 */

import "server-only";

import Anthropic from "@anthropic-ai/sdk";
import type { ValActor } from "@/lib/val/actor";
import { pageList } from "@/lib/val/pages";
import { runTool, toolsFor } from "@/lib/val/tools";
import { VAL_ASSIST_SYSTEM, buildQuestionPrompt, cleanAnswer, toolDefinitions, type ThreadLine } from "@/lib/val/values";

/** Picks and chains lookups more reliably than Haiku, for a cent or two a question. */
export const ASSIST_MODEL = "claude-sonnet-5-5";
/** Room for its thinking as well as the answer. */
const MAX_TOKENS = 4_000;
/** Most model calls for one question: finding the page, following ids through others, then the answer. */
const MAX_TURNS = 10;
/** With less time than this left, Val answers with what it has read. */
const WRAP_UP_MS = 15_000;

export type ValAnswer = { text: string | null; tools: { name: string; input: unknown }[] };

let client: Anthropic | null = null;

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());

/** The standing instructions, then the pages the asker may read, cached between the turns of a question. */
function systemFor(actor: ValActor | null): Anthropic.TextBlockParam[] {
  const pages = actor
    ? `\n\nThe pages read_page can read, each with the query it takes and what it shows. If none fits, it may be something the person asking cannot see.\n${pageList(actor.access)}`
    : "";
  return [{ type: "text", text: VAL_ASSIST_SYSTEM + pages, cache_control: { type: "ephemeral" } }];
}

async function lookUp(block: Anthropic.ToolUseBlock, actor: ValActor | null, deadline: number): Promise<Anthropic.ToolResultBlockParam> {
  const reply = { type: "tool_result", tool_use_id: block.id } as const;
  try {
    const result = await runTool(block.name, block.input, actor, deadline);
    const failed = typeof result === "object" && result !== null && "error" in result;
    return { ...reply, content: JSON.stringify(result), is_error: failed };
  } catch (err) {
    console.warn(`val: ${block.name} failed`, err);
    return { ...reply, content: "This lookup failed.", is_error: true };
  }
}

/** Val's answer to `question`, or a null text when none could be had. */
export async function answerQuestion(question: string, thread: ThreadLine[], actor: ValActor | null, deadline: number): Promise<ValAnswer> {
  const tools: ValAnswer["tools"] = [];
  if (!process.env.ANTHROPIC_API_KEY) {
    console.warn("val: no ANTHROPIC_API_KEY");
    return { text: null, tools };
  }
  client ??= new Anthropic();
  const definitions = toolDefinitions(toolsFor(actor));
  const system = systemFor(actor);
  const messages: Anthropic.MessageParam[] = [
    { role: "user", content: buildQuestionPrompt(question, thread, today(), actor?.name ?? actor?.email ?? null) },
  ];

  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const left = deadline - Date.now();
      if (left < 3_000) break;
      const last = turn === MAX_TURNS - 1 || (turn > 0 && left < WRAP_UP_MS);
      const message = await client.messages.create(
        {
          model: ASSIST_MODEL,
          max_tokens: MAX_TOKENS,
          output_config: { effort: "low" },
          system,
          tools: definitions,
          tool_choice: { type: last ? "none" : "auto" },
          messages,
        },
        { timeout: Math.min(30_000, left), maxRetries: 1 },
      );
      if (message.stop_reason === "refusal") return { text: null, tools };
      if (message.stop_reason !== "tool_use") {
        const text = message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
        return { text: cleanAnswer(text), tools };
      }
      messages.push({ role: "assistant", content: message.content });
      const calls = message.content.filter((b) => b.type === "tool_use");
      tools.push(...calls.map((b) => ({ name: b.name, input: b.input })));
      const results = await Promise.all(calls.map((b) => lookUp(b, actor, deadline - WRAP_UP_MS / 2)));
      messages.push({ role: "user", content: results });
    }
  } catch (err) {
    console.warn(`val: answering with ${ASSIST_MODEL} failed`, err);
  }
  return { text: null, tools };
}
