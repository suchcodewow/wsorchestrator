/** What the signed-in caller still has to do outside a checklist: RSVPs, Leader Choice, forms, surveys and the Diagnostic. */

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { listMyTodos } from "@/lib/inbox-todos";

export async function GET(req: Request) {
  const { error, user } = await requireUser(req);
  if (error) return error;

  return NextResponse.json({ todos: await listMyTodos(user.email) });
}
