/** Pure rules for the channels Val answers in, shared by the server and the Allow Channel Responses tab. */

import { z } from "zod";
import { VAL_CHANNEL_LIMITS } from "@/db/schema";

/**
 * A channel name as Slack keeps it: lowercase letters, digits, `-` and `_`,
 * at most 80; a leading `#` is dropped. Null for anything else.
 */
export function normalizeChannelName(value: string): string | null {
  const name = value.trim().replace(/^#/, "").toLowerCase();
  if (!name || name.length > VAL_CHANNEL_LIMITS.name) return null;
  return /^[a-z0-9][a-z0-9_-]*$/.test(name) ? name : null;
}

export const valChannelInputSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(VAL_CHANNEL_LIMITS.name + 1),
  note: z.string().max(VAL_CHANNEL_LIMITS.note).optional(),
});
