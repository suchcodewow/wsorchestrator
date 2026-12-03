/**
 * Registers the signed-in caller for the next class of their stage, Bootcamp or Intermediate, the moment
 * they press "Yes, I will attend" on /intake/registration, before they fill in the form below it. Saving
 * the form (PUT /api/intake) registers them too; this counts them as having RSVP'd before they do.
 */

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { audited, noteAudit } from "@/lib/audit";
import { attendMyIntake } from "@/lib/logistics/intake";
import { isIntakeFormId } from "@/lib/logistics/intake-values";

export const POST = audited(async function POST(req: Request) {
  const { error, user } = await requireUser(req);
  if (error) return error;
  if (!user.email) return NextResponse.json({ error: "not_in_cohort" }, { status: 404 });

  const want = new URL(req.url).searchParams.get("form");
  const result = await attendMyIntake(user.email, isIntakeFormId(want) ? want : null);
  if (!result.ok) return NextResponse.json({ error: "not_in_cohort" }, { status: 404 });
  noteAudit({ target: user.email, targetLabel: `Registration: ${user.email} will attend`, detail: { form: result.form } });
  return NextResponse.json({ form: result.form, registered: result.registered });
});
