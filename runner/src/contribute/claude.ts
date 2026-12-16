import Anthropic from "@anthropic-ai/sdk";

/**
 * The one way Contribute asks Claude for something: a system prompt, a user
 * message, and a JSON schema the reply must match.
 *
 * Streamed, because a capture of a busy workshop is a long prompt and its
 * grouping a long reply, and a request that long can outlast a plain HTTP
 * timeout. A request Claude declines is rerouted by the API to Anthropic's
 * chosen fallback model before it counts as refused (the same
 * `server-side-fallback` setting the frontend's graders use).
 */

export const CONTRIBUTE_MODEL = "claude-opus-5-5";

const MAX_TOKENS = 32_000;

let client: Anthropic | null = null;

export const claudeConfigured = () => !!process.env.ANTHROPIC_API_KEY;

export class ClaudeError extends Error {}

/** The reply's text. After a mid-reply fallback the pieces join with nothing between. */
const textOf = (content: Anthropic.Beta.BetaContentBlock[]) =>
  content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");

export async function askJson<T>(opts: {
  system: string;
  user: string;
  schema: Record<string, unknown>;
  effort?: "low" | "medium" | "high";
}): Promise<T> {
  if (!claudeConfigured()) throw new ClaudeError("this runner has no ANTHROPIC_API_KEY");
  client ??= new Anthropic();

  const stream = client.beta.messages.stream(
    {
      model: CONTRIBUTE_MODEL,
      max_tokens: MAX_TOKENS,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      thinking: { type: "adaptive" },
      output_config: { effort: opts.effort ?? "medium", format: { type: "json_schema", schema: opts.schema } },
      system: opts.system,
      messages: [{ role: "user", content: opts.user }],
    },
    { timeout: 15 * 60_000, maxRetries: 2 },
  );
  const message = await stream.finalMessage();

  if (message.stop_reason === "refusal") throw new ClaudeError("Claude declined to read this change");
  if (message.stop_reason === "max_tokens") throw new ClaudeError("Claude's reply ran out of room");
  try {
    return JSON.parse(textOf(message.content)) as T;
  } catch {
    throw new ClaudeError("Claude's reply was not readable JSON");
  }
}
