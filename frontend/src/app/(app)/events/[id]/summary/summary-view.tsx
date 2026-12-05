"use client";

/** An event's counts: who is in scope and coming, how many on each track, and the hotel's rooms night by night. */

import { motion } from "framer-motion";
import type { HotelNight, RosterCounts } from "@/lib/events/roster";
import { formatWhen } from "@/lib/format-values";
import { riseChild, staggerParent } from "@/lib/motion";
import { nightLabel } from "../../format";

export function SummaryView({
  event,
  counts,
  nights,
}: {
  event: { startDate: string; rosterRefreshedAt: string | null; tracks: { id: string; name: string }[] };
  counts: RosterCounts;
  nights: HotelNight[];
}) {
  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="grid gap-4 lg:grid-cols-2">
      <motion.div variants={riseChild} className="divide-y self-start overflow-hidden rounded-2xl border bg-card text-sm shadow-sm">
        <Row
          label="In scope"
          value={`${counts.in.toLocaleString()}: ${counts.required.toLocaleString()} required, ${counts.optional.toLocaleString()} optional`}
        />
        <Row
          label="Coming"
          value={`${counts.attending.toLocaleString()} said yes, ${counts.declined.toLocaleString()} no (${counts.requiredDeclined.toLocaleString()} required)`}
        />
        {event.tracks.map((t) => (
          <Row key={t.id} label={t.name} value={(counts.tracks[t.id] ?? 0).toLocaleString()} />
        ))}
        {event.rosterRefreshedAt && <Row label="Last refreshed" value={formatWhen(event.rosterRefreshedAt)} />}
      </motion.div>
      {nights.length === 0 ? (
        // One line needs no box of its own.
        <motion.p variants={riseChild} className="text-sm text-muted-foreground">
          Harness is not booking a hotel for this event.
        </motion.p>
      ) : (
        <motion.div variants={riseChild} className="divide-y self-start overflow-hidden rounded-2xl border bg-card text-sm shadow-sm">
          <div className="px-5 py-2.5 font-medium">Hotel rooms</div>
          {nights.map((n) => (
            <Row
              key={n.night}
              label={`Night of ${nightLabel(event.startDate, n.night)}`}
              value={`${n.rooms.toLocaleString()} ${n.rooms === 1 ? "room" : "rooms"}, ${n.confirmed.toLocaleString()} confirmed`}
            />
          ))}
        </motion.div>
      )}
    </motion.div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-5 py-2.5">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium tabular-nums">{value}</span>
    </div>
  );
}
