/**
 * The Google Sheets a Custom job may read: found and opened as the Google
 * account connected under Admin Settings → External Connectors, read only. A
 * sheet is checked when it is saved on a job, and read again each run.
 */

import "server-only";

import { googleSlidesConnection, openSlidesClients } from "@/lib/google-slides-access";

const SHEETS_API = "https://sheets.googleapis.com/v4/spreadsheets";

/** The spreadsheet id in a Sheets link, or a bare id pasted on its own. */
export function spreadsheetIdOf(input: string): string | null {
  const text = input.trim();
  const fromUrl = /\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/.exec(text)?.[1];
  if (fromUrl) return fromUrl;
  return /^[A-Za-z0-9_-]{30,}$/.test(text) ? text : null;
}

export type SheetOpen = { ok: true; spreadsheetId: string; title: string; tabs: string[] } | { ok: false; message: string };

async function token(): Promise<{ ok: true; token: string; account: string } | { ok: false; message: string }> {
  const google = await googleSlidesConnection();
  if (!google.ok) return { ok: false, message: google.message };
  const clients = await openSlidesClients(google.client, google.connection);
  if (!clients.ok) return { ok: false, message: clients.message };
  return { ok: true, token: clients.token, account: google.connection.email };
}

async function getJson(url: string, access: string): Promise<{ status: number; body: Record<string, unknown> | null }> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${access}` },
    signal: AbortSignal.timeout(30_000),
    cache: "no-store",
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> | null };
}

function refusal(status: number, body: Record<string, unknown> | null, account: string): string {
  const google = (body?.error as { message?: string } | undefined)?.message;
  if (status === 404) return `${account} cannot find that sheet. Share it with ${account} (view access is enough) and try again.`;
  if (status === 403 && /has not been used|is disabled|SERVICE_DISABLED/i.test(google ?? ""))
    return "Google Sheets API is not switched on for the Google project the app signs in with. An owner of that project must enable it.";
  if (status === 403)
    return `${account} is not allowed to open that sheet. Share it with ${account} (view access is enough) and try again.`;
  if (status === 401)
    return `Google no longer accepts ${account}'s token. Connect the account again under Admin Settings → External Connectors.`;
  return `Google answered ${status}${google ? `: ${google}` : ""}.`;
}

/** Whether the connected account can open the sheet, with its title and tab names. */
export async function openSheet(input: string): Promise<SheetOpen> {
  const id = spreadsheetIdOf(input);
  if (!id) return { ok: false, message: "That does not look like a Google Sheets link." };
  const access = await token();
  if (!access.ok) return access;
  const { status, body } = await getJson(
    `${SHEETS_API}/${encodeURIComponent(id)}?fields=${encodeURIComponent("properties.title,sheets.properties.title")}`,
    access.token,
  );
  if (status !== 200 || !body) return { ok: false, message: refusal(status, body, access.account) };
  const props = body.properties as { title?: string } | undefined;
  const sheets = (body.sheets as { properties?: { title?: string } }[] | undefined) ?? [];
  return {
    ok: true,
    spreadsheetId: id,
    title: props?.title ?? "",
    tabs: sheets.flatMap((s) => (s.properties?.title ? [s.properties.title] : [])),
  };
}

export type SheetRead = { ok: true; range: string; rows: string[][]; truncated: boolean } | { ok: false; message: string };

/** Most rows one read hands back, so one sheet cannot swamp a run. */
export const SHEET_ROW_CAP = 1000;

/** The cells of an A1 range as text, e.g. `'SKO Partner Invitees'!A1:H300`; read only. */
export async function readSheetRange(spreadsheetId: string, range: string): Promise<SheetRead> {
  const access = await token();
  if (!access.ok) return access;
  const { status, body } = await getJson(
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`,
    access.token,
  );
  if (status !== 200 || !body) {
    const message = (body?.error as { message?: string } | undefined)?.message;
    return {
      ok: false,
      message: status === 400 && message ? `Google could not read that range: ${message}` : refusal(status, body, access.account),
    };
  }
  const values = ((body.values as unknown[][] | undefined) ?? []).map((row) => row.map((cell) => String(cell ?? "")));
  return { ok: true, range: String(body.range ?? range), rows: values.slice(0, SHEET_ROW_CAP), truncated: values.length > SHEET_ROW_CAP };
}
