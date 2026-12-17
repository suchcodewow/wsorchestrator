/** The Welcome page's Upcoming Events: every event and bootcamp not yet over, soonest first, as the caller sees them. */

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { upcomingEvents } from "@/lib/upcoming-events";

export async function GET(req: Request) {
  const { error, user } = await requireUser(req);
  if (error) return error;

  return NextResponse.json({ events: await upcomingEvents(user.email) });
}
