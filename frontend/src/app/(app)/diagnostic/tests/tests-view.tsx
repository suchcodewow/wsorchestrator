"use client";

/** The eight subjects, each to start, continue or already done, after the taker says which track they are in. */

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { MyIris, SubjectStatus } from "@/lib/iris/attempts";
import { TRACKS, TRACK_LABELS, type Track } from "@/lib/iris/subjects";
import { riseChild, staggerParent } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { motion } from "framer-motion";
import { ArrowRight, CheckCircle2, Circle, Lightbulb, Loader2, Lock, PlayCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

const STATUS_ICON: Record<SubjectStatus, React.ReactNode> = {
  completed: <CheckCircle2 className="size-5 text-emerald-600 dark:text-emerald-400" />,
  in_progress: <PlayCircle className="size-5 text-brand" />,
  available: <Circle className="size-5 text-muted-foreground/60" />,
  unavailable: <Lock className="size-4.5 text-muted-foreground/50" />,
};

export function TestsView({ mine, retake, selfId }: { mine: MyIris; retake: MyIris | null; selfId: string | null }) {
  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="space-y-6">
      <motion.div variants={riseChild} className="space-y-1.5">
        <h2 className="text-xl font-medium tracking-tight">Placement tests</h2>
        <p className="text-sm text-muted-foreground tnum">
          {mine.completed} of {mine.open} done
          {mine.track && <> · {TRACK_LABELS[mine.track]}</>}
        </p>
      </motion.div>

      <motion.div
        variants={riseChild}
        role="note"
        className="flex gap-3 rounded-2xl border border-brand/30 bg-brand-subtle/40 px-5 py-4 text-sm shadow-sm"
      >
        <Lightbulb className="mt-0.5 size-5 shrink-0 text-brand" />
        <div className="space-y-1">
          <p className="font-medium">Complete these assessments on your own!</p>
          <p className="text-muted-foreground">
            These assessments have one goal: assign prework that helps you the most right now. If you use AI or a search engine to answer
            questions, you could miss foundational concepts that are required to be successful during in-person sessions.
          </p>
        </div>
      </motion.div>

      {!mine.track && (
        <motion.div variants={riseChild}>
          <TrackPicker />
        </motion.div>
      )}

      <motion.div
        variants={riseChild}
        className={cn(
          "divide-y overflow-hidden rounded-2xl border bg-card text-sm shadow-sm",
          !mine.track && "pointer-events-none opacity-50",
        )}
        aria-disabled={!mine.track}
      >
        {mine.subjects.map((s) => (
          <div key={s.key} className="flex items-center gap-4 px-5 py-4">
            <span className="flex size-5 shrink-0 items-center justify-center">{STATUS_ICON[s.status]}</span>
            <div className="min-w-0 flex-1">
              <p className="font-medium">{s.name}</p>
              {s.blurb && <p className="text-muted-foreground">{s.blurb}</p>}
            </div>
            <SubjectAction subject={s.key} status={s.status} selfId={selfId} />
          </div>
        ))}
      </motion.div>

      {retake && (
        <>
          <motion.div variants={riseChild} className="space-y-1.5">
            <h2 className="text-xl font-medium tracking-tight">After Intermediate</h2>
            <p className="text-sm text-muted-foreground tnum">
              {retake.completed} of {retake.open} done
            </p>
          </motion.div>
          <motion.div variants={riseChild} className="divide-y overflow-hidden rounded-2xl border bg-card text-sm shadow-sm">
            {retake.subjects.map((s) => (
              <div key={s.key} className="flex items-center gap-4 px-5 py-4">
                <span className="flex size-5 shrink-0 items-center justify-center">{STATUS_ICON[s.status]}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{s.name}</p>
                  {s.blurb && <p className="text-muted-foreground">{s.blurb}</p>}
                </div>
                <SubjectAction subject={s.key} status={s.status} selfId={selfId} form="C" />
              </div>
            ))}
          </motion.div>
        </>
      )}
    </motion.div>
  );
}

function SubjectAction({
  subject,
  status,
  selfId,
  form = "A",
}: {
  subject: string;
  status: SubjectStatus;
  selfId: string | null;
  form?: "A" | "C";
}) {
  if (status === "completed") {
    return <span className="text-muted-foreground">Done</span>;
  }
  if (status === "unavailable") {
    // An administrator can do something about it: approve the subject's questions.
    if (selfId) {
      return (
        <Link href={`/diagnostic-settings/questions?subject=${subject}`} className="text-right text-muted-foreground hover:underline">
          Not open yet
          <span className="block text-xs">Too few approved questions</span>
        </Link>
      );
    }
    return <span className="text-muted-foreground">Not open yet</span>;
  }
  if (status === "in_progress") {
    return (
      <Button asChild variant="brand" size="sm">
        <Link href={`/diagnostic/tests/${subject}${form === "C" ? "?form=C" : ""}`}>
          Continue
          <ArrowRight />
        </Link>
      </Button>
    );
  }
  return <StartButton subject={subject} form={form} />;
}

/** Start opens a must-read on answering honestly, and the test begins only once the taker ticks that they have read it. */
function StartButton({ subject, form }: { subject: string; form: "A" | "C" }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [agreed, setAgreed] = useState(false);

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          setAgreed(false);
          setOpen(true);
        }}
      >
        Start
        <ArrowRight />
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <p className="text-xs font-semibold uppercase tracking-wider text-brand">Must read</p>
            <DialogTitle>Scoring high is not the goal</DialogTitle>
          </DialogHeader>
          <DialogDescription asChild>
            <div className="space-y-3 text-sm text-foreground">
              <p>This test is not looking for a high score. It finds where you are today, and that decides the training path you get.</p>
              <p>
                Please do not use AI, a search engine or anyone else to answer these questions. A score you got with help puts you on a
                harder path than you&apos;re ready for. Cheating only hurts you.
              </p>
              <p>
                Every question has an &ldquo;I don&apos;t know&rdquo; option on purpose. Choosing it is completely fine, and it helps match
                your path to what you actually know.
              </p>
            </div>
          </DialogDescription>
          <label className="flex items-start gap-2.5 rounded-lg border border-brand/30 bg-brand-subtle/40 px-3 py-2.5 text-sm">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 size-4 accent-brand" />
            <span>I acknowledge that I will answer on my own, without AI or other help.</span>
          </label>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="brand"
              disabled={!agreed}
              onClick={() => router.push(`/diagnostic/tests/${subject}${form === "C" ? "?form=C" : ""}`)}
            >
              Start the test
              <ArrowRight />
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function TrackPicker() {
  const router = useRouter();
  const [saving, setSaving] = useState<Track | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function choose(track: Track) {
    setSaving(track);
    setError(null);
    try {
      const res = await fetch("/api/diagnostic/me/track", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ track }),
      });
      if (!res.ok) throw new Error(`Could not save (${res.status})`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
      setSaving(null);
    }
  }

  return (
    <div className="space-y-4 rounded-2xl border border-brand/30 bg-brand-subtle/40 p-5 shadow-sm">
      <p className="font-medium">Which role are you joining in?</p>
      <div className="flex flex-wrap gap-2">
        {TRACKS.map((t) => (
          <Button key={t} variant="outline" onClick={() => void choose(t)} disabled={saving !== null}>
            {saving === t && <Loader2 className="animate-spin" />}
            {TRACK_LABELS[t]}
          </Button>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
