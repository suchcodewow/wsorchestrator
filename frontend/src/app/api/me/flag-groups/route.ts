/** The feature flag groups this account can turn on in the workshops it books. */

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { audited, noteAudit } from "@/lib/audit";
import { createFlagGroup, FLAG_GROUP_STATUS, listFlagGroups, readFlagGroupBody } from "@/lib/feature-flag-groups";
import { FLAG_GROUP_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";

export async function GET(req: Request) {
  const { error, user } = await requireUser(req);
  if (error) return error;
  const { rows, page, hasMore } = await listFlagGroups(user.id, parseListQuery(new URL(req.url).searchParams, FLAG_GROUP_LIST));
  return NextResponse.json({ groups: rows, page, hasMore });
}

export const POST = audited(async function POST(req: Request) {
  const { error, user } = await requireUser(req);
  if (error) return error;

  const parsed = readFlagGroupBody(await req.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: FLAG_GROUP_STATUS[parsed.error] });

  const result = await createFlagGroup(user.id, parsed.input, user.id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: FLAG_GROUP_STATUS[result.error] });
  noteAudit({ target: result.group.id, targetLabel: result.group.name });
  return NextResponse.json({ group: result.group }, { status: 201 });
});
