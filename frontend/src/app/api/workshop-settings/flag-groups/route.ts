/** The feature flag groups every workshop can turn on in its Harness account. */

import { NextResponse } from "next/server";
import { requireAdministrator } from "@/lib/api-auth";
import { audited, noteAudit } from "@/lib/audit";
import { createFlagGroup, FLAG_GROUP_STATUS, listFlagGroups, readFlagGroupBody } from "@/lib/feature-flag-groups";
import { FLAG_GROUP_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";

export async function GET(req: Request) {
  const { error } = await requireAdministrator(req);
  if (error) return error;
  const { rows, page, hasMore } = await listFlagGroups(null, parseListQuery(new URL(req.url).searchParams, FLAG_GROUP_LIST));
  return NextResponse.json({ groups: rows, page, hasMore });
}

export const POST = audited(async function POST(req: Request) {
  const { error, user } = await requireAdministrator(req);
  if (error) return error;

  const parsed = readFlagGroupBody(await req.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: FLAG_GROUP_STATUS[parsed.error] });

  const result = await createFlagGroup(null, parsed.input, user.id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: FLAG_GROUP_STATUS[result.error] });
  noteAudit({ target: result.group.id, targetLabel: result.group.name });
  return NextResponse.json({ group: result.group }, { status: 201 });
});
