/** The Welcome page's Next Classes cards: the Google Meetings and the next class for Bootcamp and for Intermediate. */

import { NextResponse } from "next/server";
import { requireEvalsViewer } from "@/lib/api-auth";
import { nextClasses } from "@/lib/next-classes";

export async function GET(req: Request) {
  const { error } = await requireEvalsViewer(req);
  if (error) return error;

  return NextResponse.json(await nextClasses());
}
