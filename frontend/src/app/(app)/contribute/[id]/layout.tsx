/** One captured workshop: its name, where its capture stands and any notes the runner left, above a tab per source. */

import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { TriangleAlert } from "lucide-react";
import { auth, signInPath } from "@/auth";
import { getCapture, isCapturing } from "@/lib/contribute/captures";
import { canUseWorkshops } from "@/lib/roles";
import { CaptureState } from "../capture-state";
import { CaptureTabs } from "./capture-header";

export const metadata: Metadata = { title: "Contribute" };

export default async function CaptureLayout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  if (!canUseWorkshops(session.user.access)) notFound();
  const { id } = await params;
  const detail = await getCapture(session.user.id, id);
  if (!detail) notFound();
  const { capture, counts } = detail;

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="text-3xl font-medium tracking-tight">{capture.workshopName}</h1>
        {capture.status !== "ready" && <CaptureState status={capture.status} error={capture.error} className="text-sm" />}
      </div>

      {capture.status === "ready" && capture.error && (
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-500" />
          <span>{capture.error}</span>
        </p>
      )}

      <CaptureTabs id={id} counts={counts} working={isCapturing(capture.status)} />

      {children}
    </div>
  );
}
