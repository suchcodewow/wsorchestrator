/** Changes what one of a bootcamp's Additional Staff may do there, or takes them off it. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCaller } from "@/lib/api-auth";
import { audited, noteAudit } from "@/lib/audit";
import { canManageTrainingSettings } from "@/lib/roles";
import { STAFF_STATUS_FOR, staffLevelSchema, removeStaff, setStaffLevel } from "@/lib/scheduler/additional-staff";

const idSchema = z.string().uuid();

export const PATCH = audited(async function PATCH(req: Request, { params }: { params: Promise<{ id: string; staffId: string }> }) {
  const { error } = await requireCaller(req, canManageTrainingSettings);
  if (error) return error;

  const { id, staffId } = await params;
  const bootcamp = idSchema.safeParse(id);
  const member = idSchema.safeParse(staffId);
  if (!bootcamp.success || !member.success) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const parsed = staffLevelSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const result = await setStaffLevel(bootcamp.data, member.data, parsed.data.level);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: STAFF_STATUS_FOR[result.error] });
  noteAudit({ target: member.data, targetLabel: `${result.email}, ${parsed.data.level} on bootcamp ${bootcamp.data}` });
  return NextResponse.json({ ok: true, level: parsed.data.level });
});

export const DELETE = audited(async function DELETE(req: Request, { params }: { params: Promise<{ id: string; staffId: string }> }) {
  const { error } = await requireCaller(req, canManageTrainingSettings);
  if (error) return error;

  const { id, staffId } = await params;
  const bootcamp = idSchema.safeParse(id);
  const member = idSchema.safeParse(staffId);
  if (!bootcamp.success || !member.success) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const result = await removeStaff(bootcamp.data, member.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 404 });
  noteAudit({ target: member.data, targetLabel: `${result.email}, off the Additional Staff of bootcamp ${bootcamp.data}` });
  return NextResponse.json({ ok: true });
});
