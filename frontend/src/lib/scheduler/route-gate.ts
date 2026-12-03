/**
 * The gates the `/api/scheduler/bootcamps/{id}/…` routes go through: who the
 * caller is, and whether they may read or change that one bootcamp. A
 * Training role reaches every bootcamp; someone on a bootcamp's Additional
 * Staff reaches only theirs, and changes it only at Edit (`staff-access.ts`).
 * Anyone else gets the 403 they always did.
 */

import "server-only";

import { NextResponse } from "next/server";
import { requireCaller, type CallerGate } from "@/lib/api-auth";
import { canSeeScheduler } from "@/lib/roles";
import { mayEditBootcamp, mayReadBootcamp } from "@/lib/scheduler/staff-access";

const forbidden = (): CallerGate => ({ error: NextResponse.json({ error: "forbidden" }, { status: 403 }), user: null });

/** The caller, when they may read bootcamp `id`. */
export async function requireBootcampReader(req: Request, id: string): Promise<CallerGate> {
  const gate = await requireCaller(req, canSeeScheduler);
  if (gate.error) return gate;
  return (await mayReadBootcamp(gate.user, id)) ? gate : forbidden();
}

/** The caller, when they may change bootcamp `id`: a Training administrator, or Edit on its Additional Staff. */
export async function requireBootcampEditor(req: Request, id: string): Promise<CallerGate> {
  const gate = await requireCaller(req, canSeeScheduler);
  if (gate.error) return gate;
  return (await mayEditBootcamp(gate.user, id)) ? gate : forbidden();
}
