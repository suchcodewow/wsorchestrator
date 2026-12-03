/** One bootcamp's Additional Staff, a page at a time, and adding someone to it. */

import { NextResponse } from "next/server";
import { requireBootcampReader } from "@/lib/scheduler/route-gate";
import { z } from "zod";
import { requireCaller } from "@/lib/api-auth";
import { audited, noteAudit } from "@/lib/audit";
import { STAFF_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { canManageTrainingSettings } from "@/lib/roles";
import { bootcampExists } from "@/lib/scheduler/bootcamps";
import { addStaff, addStaffSchema, STAFF_STATUS_FOR, staffCount, listStaff } from "@/lib/scheduler/additional-staff";

const idSchema = z.string().uuid();

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  const { error } = await requireBootcampReader(req, (await params).id);
  if (error) return error;

  const id = idSchema.safeParse((await params).id);
  if (!id.success || !(await bootcampExists(id.data))) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const query = parseListQuery(new URL(req.url).searchParams, STAFF_LIST);
  const [{ rows, page, hasMore }, total] = await Promise.all([listStaff(id.data, query), staffCount(id.data)]);
  return NextResponse.json({ staff: rows, page, hasMore, total });
}

export const POST = audited(async function POST(req: Request, { params }: Params) {
  const { error, user } = await requireCaller(req, canManageTrainingSettings);
  if (error) return error;

  const id = idSchema.safeParse((await params).id);
  if (!id.success) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const parsed = addStaffSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const result = await addStaff(user.id, id.data, parsed.data);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: STAFF_STATUS_FOR[result.error] });
  }
  noteAudit({ target: result.member.id, targetLabel: `${result.member.email}, Additional Staff of bootcamp ${id.data}` });
  return NextResponse.json(result.member);
});
