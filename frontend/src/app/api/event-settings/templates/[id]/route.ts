/** One RSVP template: reading, replacing or removing it. Events started from it keep their own copy. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCaller } from "@/lib/api-auth";
import { audited } from "@/lib/audit";
import { rsvpTemplateInputSchema } from "@/lib/events/questions";
import { TEMPLATE_STATUS_FOR, deleteTemplate, getTemplate, updateTemplate } from "@/lib/events/templates";
import { canManageEventSettings, canUseEvents } from "@/lib/roles";

const idSchema = z.string().uuid();

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  const { error } = await requireCaller(req, canUseEvents);
  if (error) return error;

  const id = idSchema.safeParse((await params).id);
  const template = id.success ? await getTemplate(id.data) : null;
  if (!template) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json(template);
}

export const PUT = audited(async function PUT(req: Request, { params }: Params) {
  const { error } = await requireCaller(req, canManageEventSettings);
  if (error) return error;

  const id = idSchema.safeParse((await params).id);
  if (!id.success) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const parsed = rsvpTemplateInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const result = await updateTemplate(id.data, parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: TEMPLATE_STATUS_FOR[result.error] });
  return NextResponse.json({ ok: true });
});

export const DELETE = audited(async function DELETE(req: Request, { params }: Params) {
  const { error } = await requireCaller(req, canManageEventSettings);
  if (error) return error;

  const id = idSchema.safeParse((await params).id);
  if (!id.success) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const result = await deleteTemplate(id.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 404 });
  return NextResponse.json({ ok: true });
});
