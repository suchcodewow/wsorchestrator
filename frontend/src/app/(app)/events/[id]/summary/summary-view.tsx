"use client";

/** An event's counts: who is in scope and coming, how many on each track, and the hotel's rooms night by night. */

import { motion } from "framer-motion";
import type { HotelNight, RosterCounts } from "@/lib/events/roster";
import { formatWhen } from "@/lib/format-values";
import { riseChild, staggerParent } from "@/lib/motion";
import { nightLabel } from "../../format";

/** A row of the hotel panel: the night, then its confirmed rooms and its most. */
const ROOM_ROW = "grid grid-cols-[1fr_5rem_5rem] items-center gap-3 px-5 py-2.5";

/** A row of the track panel: the track, then required and optional, each with those who said yes. */
const TRACK_ROW = "grid grid-cols-[1fr_4.5rem_4.5rem_4.5rem_4.5rem] items-center gap-3 px-5 py-2.5";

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
      {event.tracks.length > 0 && (
        <motion.div variants={riseChild} className="divide-y self-start overflow-hidden rounded-2xl border bg-card text-sm shadow-sm">
          <div className={TRACK_ROW}>
            <span className="font-medium">Track RSVPs</span>
            <span className="text-right font-medium">Required</span>
            <span className="text-right font-medium">RSVP&apos;d</span>
            <span className="text-right font-medium">Optional</span>
            <span className="text-right font-medium">RSVP&apos;d</span>
          </div>
          {event.tracks.map((t) => {
            const r = counts.trackRsvp[t.id];
            return (
              <div key={t.id} className={TRACK_ROW}>
                <span className="text-muted-foreground">{t.name}</span>
                <Num n={r?.required} />
                <Num n={r?.requiredYes} />
                <Num n={r?.optional} />
                <Num n={r?.optionalYes} />
              </div>
            );
          })}
        </motion.div>
      )}
      {nights.length === 0 ? (
        // One line needs no box of its own.
        <motion.p variants={riseChild} className="text-sm text-muted-foreground">
          Harness is not booking a hotel for this event.
        </motion.p>
      ) : (
        <motion.div variants={riseChild} className="divide-y self-start overflow-hidden rounded-2xl border bg-card text-sm shadow-sm">
          <div className={ROOM_ROW}>
            <span className="font-medium">Hotel rooms</span>
            <span className="text-right font-medium">Confirmed</span>
            <span className="text-right font-medium">Max</span>
          </div>
          {nights.map((n) => (
            <div key={n.night} className={ROOM_ROW}>
              <span className="text-muted-foreground">Night of {nightLabel(event.startDate, n.night)}</span>
              <span className="text-right font-medium tabular-nums">{n.confirmed.toLocaleString()}</span>
              <span className="text-right font-medium tabular-nums">{n.rooms.toLocaleString()}</span>
            </div>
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

function Num({ n }: { n: number | undefined }) {
  return <span className="text-right font-medium tabular-nums">{(n ?? 0).toLocaleString()}</span>;
}
