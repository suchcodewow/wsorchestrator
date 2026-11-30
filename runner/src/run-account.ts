import type { HarnessAccount } from "./config.js";
import { runHarnessToken, type RunRow } from "./db.js";
import { openSecret, secretsConfigured } from "./secret-box.js";

/**
 * Which Harness account a run deploys into.
 *
 * Null is this deployment's own (`HARNESS_ACCOUNT_ID` / `HARNESS_API_KEY`),
 * which is every run booked without a token. A run booked with one of the
 * organizer's saved tokens gets that token's account, and only that account:
 * when the token is gone or cannot be opened this says why rather than falling
 * back to the site's, because a workshop built into the wrong account — or a
 * teardown aimed at it — is worse than one that stops and says so.
 */
export type RunAccount = { ok: true; account: HarnessAccount | null } | { ok: false; reason: string };

export async function resolveRunAccount(run: RunRow): Promise<RunAccount> {
  if (!run.harness_token_id && !run.harness_account_id) return { ok: true, account: null };

  const where = run.harness_account_id ? `Harness account ${run.harness_account_id}` : "the organizer's Harness account";
  const token = await runHarnessToken(run);
  if (!token) {
    return {
      ok: false,
      reason: `the saved Harness token this workshop deploys into ${where} with has been removed from My Harness tokens`,
    };
  }
  if (!secretsConfigured()) {
    return { ok: false, reason: `this runner has no HARNESS_TOKEN_ENC_KEY or AUTH_SECRET, so the token for ${where} cannot be decrypted` };
  }
  const apiKey = openSecret(token.secret);
  if (apiKey === null) {
    return { ok: false, reason: `the saved Harness token for ${where} cannot be decrypted with this deployment's key — save it again` };
  }
  if (run.harness_account_id && token.accountId !== run.harness_account_id) {
    return { ok: false, reason: `the saved token now belongs to account ${token.accountId}, not ${run.harness_account_id}` };
  }
  return { ok: true, account: { accountId: token.accountId, apiKey } };
}
