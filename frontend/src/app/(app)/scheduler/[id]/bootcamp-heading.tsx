/** A bootcamp's title with the pencil beside it for whoever may change it, as an event's heading has. */

import { facilityPicks } from "@/lib/scheduler/facilities";
import { getBootcamp } from "@/lib/scheduler/bootcamps";
import { copySources } from "@/lib/scheduler/schedule";
import { mayEditBootcamp } from "@/lib/scheduler/staff-access";
import { canManageTrainingSettings, type Access } from "@/lib/roles";
import { EditBootcampButton } from "./edit-bootcamp-button";
import { bootcampTitle } from "./schedule-page";

export async function BootcampHeading({
  id,
  startDate,
  viewer,
}: {
  id: string;
  startDate: string;
  viewer: { access: Access; email: string | null };
}) {
  const canEdit = await mayEditBootcamp(viewer, id);
  const [bootcamp, facilities, sources] = canEdit ? await Promise.all([getBootcamp(id), facilityPicks(), copySources(id)]) : [null];
  return (
    <div className="flex items-center gap-2">
      <h1 className="text-3xl font-medium tracking-tight">{bootcampTitle(startDate)}</h1>
      {bootcamp && facilities && sources && (
        <EditBootcampButton
          bootcamp={bootcamp}
          facilities={facilities}
          sources={sources}
          canManageStaff={canManageTrainingSettings(viewer.access)}
          schedulePath={bootcamp.status === "active" ? "/scheduler/active/schedule" : `/scheduler/${id}`}
        />
      )}
    </div>
  );
}
