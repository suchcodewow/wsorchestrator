"use client";

/**
 * Creates or edits one assessment: its name, the session and group it scores,
 * whether it is offered, and its criteria in order. Once anyone has been
 * scored on it the session and group are fixed, and a criterion that has been
 * scored is retired rather than deleted when it is removed.
 */

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { ArrowDown, ArrowLeft, ArrowUp, Loader2, Plus, Save, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FloatingField, FloatingSelect, FloatingTextarea } from "@/components/ui/floating-field";
import { useRequiredCheck } from "@/components/use-required-check";
import {
  ASSESSMENT_WEIGHT,
  EVALS_ASSESSMENT_AUDIENCES,
  EVALS_ASSESSMENT_LIMITS,
  EVALS_ASSESSMENT_STAGES,
  type EvalsAssessmentAudience,
  type EvalsAssessmentStage,
} from "@/db/schema";
import { AUDIENCE_LABELS, STAGE_LABELS } from "@/lib/evals/assessment-values";
import type { AssessmentDetail } from "@/lib/evals/assessments";
import { riseChild, staggerParent } from "@/lib/motion";
import { confirmDialog } from "@/components/ui/confirm";

type Detail = Omit<AssessmentDetail, "createdAt" | "updatedAt"> & { createdAt: string; updatedAt: string };

/** A criterion being edited; `key` keeps React's rows straight while new ones have no id. */
type Draft = { key: string; id?: string; name: string; description: string; scored: boolean };

const LIST = "/evals-settings/assessments";

const ERRORS: Record<string, string> = {
  invalid: "Give the assessment a name and every criterion a name.",
  not_found: "That assessment was removed — go back to the list.",
  locked: "Someone has been scored on this assessment, so its session and group can no longer change.",
  has_scores: "Someone has been scored or recorded on this assessment, so it is kept. Make it inactive instead.",
  forbidden: "Your own role changed — reload the page.",
};

let nextKey = 0;
const newKey = () => `new-${nextKey++}`;

export function AssessmentEditor({ assessment }: { assessment: Detail | null }) {
  const router = useRouter();
  const locked = (assessment?.submissions ?? 0) > 0;
  const [name, setName] = useState(assessment?.name ?? "");
  const [stage, setStage] = useState<EvalsAssessmentStage>(assessment?.stage ?? "bootcamp");
  const [audience, setAudience] = useState<EvalsAssessmentAudience>(assessment?.audience ?? "both");
  const [active, setActive] = useState(assessment?.active ?? true);
  const [weightTyped, setWeightTyped] = useState(String(assessment?.weight ?? ASSESSMENT_WEIGHT.default));
  const [criteria, setCriteria] = useState<Draft[]>(
    assessment?.criteria.map((c) => ({ key: c.id, ...c })) ?? [{ key: newKey(), name: "", description: "", scored: false }],
  );
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const missing = new Set<string>();
  if (!name.trim()) missing.add("assessment-name");
  for (const c of criteria) if (!c.name.trim()) missing.add(`criterion-name-${c.key}`);
  const check = useRequiredCheck(missing);

  function change(key: string, patch: Partial<Draft>) {
    setCriteria((list) => list.map((c) => (c.key === key ? { ...c, ...patch } : c)));
  }

  function move(index: number, by: -1 | 1) {
    setCriteria((list) => {
      const next = [...list];
      const [item] = next.splice(index, 1);
      next.splice(index + by, 0, item!);
      return next;
    });
  }

  async function request(kind: "save" | "delete", url: string, init: RequestInit) {
    setBusy(kind);
    setError(null);
    try {
      const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(ERRORS[body?.error ?? ""] ?? `Could not save (${res.status}).`);
        return null;
      }
      return body ?? {};
    } catch {
      setError("Could not reach the server.");
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    const payload = {
      name,
      stage,
      audience,
      active,
      weight: Number(weightTyped),
      criteria: criteria.map(({ id, name, description }) => ({ id, name, description })),
    };
    const body = assessment
      ? await request("save", `/api/evals/assessments/${assessment.id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        })
      : await request("save", "/api/evals/assessments", { method: "POST", body: JSON.stringify(payload) });
    if (!body) return;
    router.push(LIST);
    router.refresh();
  }

  async function remove() {
    if (
      !assessment ||
      !(await confirmDialog({ title: `Remove the assessment “${assessment.name}”?`, confirmLabel: "Remove", destructive: true }))
    )
      return;
    const body = await request("delete", `/api/evals/assessments/${assessment.id}`, { method: "DELETE" });
    if (!body) return;
    router.push(LIST);
    router.refresh();
  }

  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="max-w-3xl space-y-6">
      <motion.div variants={riseChild} className="space-y-4">
        <Link
          href={LIST}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" />
          Assessments
        </Link>
        <div className="space-y-1.5">
          <h2 className="text-xl font-medium tracking-tight">{assessment ? assessment.name : "New assessment"}</h2>
          {assessment && (
            <p className="text-sm text-muted-foreground">
              <span className="font-medium text-foreground">
                {assessment.submissions.toLocaleString()} {assessment.submissions === 1 ? "attendee" : "attendees"}
              </span>{" "}
              scored on it
              {locked && ", so its session and group are fixed"}.
            </p>
          )}
        </div>
      </motion.div>

      <motion.div variants={staggerParent(0.04)} className="divide-y overflow-hidden rounded-2xl border bg-card shadow-sm">
        <motion.section variants={riseChild} className="space-y-4 px-5 py-4">
          <FloatingField
            id="assessment-name"
            label="Name"
            required
            {...check.flag("assessment-name")}
            wrapperClassName={check.shake("assessment-name")}
            value={name}
            maxLength={EVALS_ASSESSMENT_LIMITS.name}
            onChange={(e) => setName(e.target.value)}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <FloatingSelect
              id="assessment-stage"
              label="Session"
              value={stage}
              disabled={locked}
              onChange={(e) => setStage(e.target.value as EvalsAssessmentStage)}
            >
              {EVALS_ASSESSMENT_STAGES.map((s) => (
                <option key={s} value={s}>
                  {STAGE_LABELS[s]}
                </option>
              ))}
            </FloatingSelect>
            <FloatingSelect
              id="assessment-audience"
              label="Group"
              value={audience}
              disabled={locked}
              onChange={(e) => setAudience(e.target.value as EvalsAssessmentAudience)}
            >
              {EVALS_ASSESSMENT_AUDIENCES.map((a) => (
                <option key={a} value={a}>
                  {AUDIENCE_LABELS[a]}
                </option>
              ))}
            </FloatingSelect>
          </div>
          <div className="space-y-1">
            <FloatingField
              id="assessment-weight"
              label="Weight"
              type="number"
              inputMode="decimal"
              min={ASSESSMENT_WEIGHT.min}
              max={ASSESSMENT_WEIGHT.max}
              step={0.1}
              value={weightTyped}
              onChange={(e) => setWeightTyped(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              How much this counts in Live Sessions&apos; weighted score, against the session&apos;s other assessments: 2 counts double
              1. Changing it re-scores everyone, including past bootcamps. The unweighted score ignores it.
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="size-3.5 shrink-0 accent-brand"
            />
            Active — offered for scoring on the eVals page
          </label>
        </motion.section>

        {criteria.map((c, i) => (
          <motion.div key={c.key} variants={riseChild} className="px-5 py-4">
            <div className="flex items-start gap-2">
              <span className="mt-2 w-6 shrink-0 text-sm text-muted-foreground">{i + 1}.</span>
              <div className="flex-1 space-y-3">
                <FloatingField
                  id={`criterion-name-${c.key}`}
                  label={`Criterion ${i + 1}`}
                  required
                  {...check.flag(`criterion-name-${c.key}`)}
                  wrapperClassName={check.shake(`criterion-name-${c.key}`)}
                  value={c.name}
                  maxLength={EVALS_ASSESSMENT_LIMITS.criterionName}
                  onChange={(e) => change(c.key, { name: e.target.value })}
                />
                <FloatingTextarea
                  id={`criterion-description-${c.key}`}
                  label="What a judge should look for"
                  value={c.description}
                  maxLength={EVALS_ASSESSMENT_LIMITS.description}
                  onChange={(e) => change(c.key, { description: e.target.value })}
                />
                {c.scored && (
                  <p className="text-xs text-muted-foreground">
                    Already scored. Removing it stops it being asked; the scores given keep it.
                  </p>
                )}
              </div>
              <div className="flex shrink-0 flex-col gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Move criterion ${i + 1} up`}
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp className="size-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Move criterion ${i + 1} down`}
                  disabled={i === criteria.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown className="size-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove criterion ${i + 1}`}
                  disabled={criteria.length === 1}
                  className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => setCriteria((list) => list.filter((x) => x.key !== c.key))}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </div>
          </motion.div>
        ))}
        <motion.div variants={riseChild} className="flex flex-wrap items-center gap-3 px-5 py-4">
          <Button
            variant="outline"
            disabled={criteria.length >= EVALS_ASSESSMENT_LIMITS.criteria}
            onClick={() => setCriteria((list) => [...list, { key: newKey(), name: "", description: "", scored: false }])}
          >
            <Plus />
            Add criterion
          </Button>
          <span className="text-sm text-muted-foreground">
            {criteria.length} {criteria.length === 1 ? "criterion" : "criteria"}, each scored 1 to 4
          </span>
        </motion.div>
      </motion.div>

      {error && (
        <motion.p variants={riseChild} role="alert" className="text-sm text-destructive">
          {error}
        </motion.p>
      )}

      <motion.div variants={riseChild} className="flex flex-wrap items-center justify-between gap-3">
        <Button
          variant="brand"
          disabled={busy !== null || criteria.length > EVALS_ASSESSMENT_LIMITS.criteria}
          onClick={() => check.run(save)}
        >
          {busy === "save" ? <Loader2 className="animate-spin" /> : <Save />}
          {assessment ? "Save" : "Create"}
        </Button>
        {assessment && !locked && (
          <Button
            variant="ghost"
            disabled={busy !== null}
            className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            onClick={remove}
          >
            {busy === "delete" ? <Loader2 className="animate-spin" /> : <Trash2 />}
            Remove assessment
          </Button>
        )}
      </motion.div>
    </motion.div>
  );
}
