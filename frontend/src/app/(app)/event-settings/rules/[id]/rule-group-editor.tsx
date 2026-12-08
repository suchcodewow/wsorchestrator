"use client";

/**
 * Edits one rule group: its name, whether someone must match every rule or
 * any one, and the rules. Beside them, who the rules match on the HiBob
 * employee list as they stand, before anything is saved.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { ArrowLeft, Loader2, Plus, Save, Search, Trash2, X } from "lucide-react";
import { INLINE_SELECT } from "@/components/ui/inline-select";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { confirmDialog } from "@/components/ui/confirm";
import { FloatingField } from "@/components/ui/floating-field";
import { useRequiredCheck } from "@/components/use-required-check";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { EVENT_LIMITS, RULE_MATCHES, type EventRule, type RuleMatch } from "@/db/schema";
import { EVENT_FIELDS, FIELD_IDS, fieldOf, operatorsFor } from "@/lib/events/fields";
import { riseChild, staggerParent } from "@/lib/motion";
import { formatWhen } from "@/lib/format-values";
import { RuleValues } from "./rule-values";

const ERRORS: Record<string, string> = {
  invalid: "Give every rule at least one value that fits it.",
  duplicate: "Another rule group has that name.",
  full: "There are as many rule groups as there can be; remove one first.",
  not_found: "Someone removed this rule group.",
};

const MATCH_LABELS: Record<RuleMatch, string> = { all: "every rule", any: "any one rule" };

const newRule = (): EventRule => ({ id: `r-${crypto.randomUUID().slice(0, 8)}`, field: "department", operator: "is", values: [] });

export type EditableRuleGroup = { id: string; name: string; match: RuleMatch; rules: EventRule[]; events: number; updatedAt: string };

export function RuleGroupEditor({ group }: { group: EditableRuleGroup | null }) {
  const router = useRouter();
  const [name, setName] = useState(group?.name ?? "");
  const [match, setMatch] = useState<RuleMatch>(group?.match ?? "all");
  const [rules, setRules] = useState<EventRule[]>(group?.rules ?? [newRule()]);
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const complete = rules.every((r) => r.values.length > 0);
  const missing = new Set<string>();
  if (!name.trim()) missing.add("group-name");
  for (const r of rules) if (r.values.length === 0) missing.add(`rule-${r.id}`);
  const check = useRequiredCheck(missing);

  function change(id: string, patch: Partial<EventRule>) {
    setRules((list) => list.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  function setField(rule: EventRule, field: string) {
    const kind = fieldOf(field)?.kind;
    const sameKind = kind === fieldOf(rule.field)?.kind;
    change(rule.id, { field, operator: sameKind ? rule.operator : operatorsFor(field)[0]!.id, values: sameKind ? rule.values : [] });
  }

  async function save() {
    setBusy("save");
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(group ? `/api/event-settings/rule-groups/${group.id}` : "/api/event-settings/rule-groups", {
        method: group ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, match, rules }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(ERRORS[body?.error ?? ""] ?? `Could not save (${res.status}).`);
        return;
      }
      if (group) {
        if (body?.refreshed)
          setNotice(`Saved, and refreshed the roster of ${body.refreshed} ${body.refreshed === 1 ? "event" : "events"}.`);
        router.refresh();
      } else router.replace(`/event-settings/rules/${body.id}`);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!group) return;
    if (
      !(await confirmDialog({
        title: `Remove the rule group “${group.name}”?`,
        description:
          group.events > 0
            ? `${group.events} ${group.events === 1 ? "event or track follows" : "events and tracks follow"} it. They keep their roster as it is and follow no rules.`
            : undefined,
        confirmLabel: "Remove",
        destructive: true,
      }))
    )
      return;
    setBusy("delete");
    setError(null);
    try {
      const res = await fetch(`/api/event-settings/rule-groups/${group.id}`, { method: "DELETE" });
      if (!res.ok && res.status !== 404) {
        setError(`Could not remove it (${res.status}).`);
        return;
      }
      router.replace("/event-settings/rules");
      router.refresh();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="space-y-6">
      <motion.div variants={riseChild} className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1.5">
          <Link href="/event-settings/rules" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-3.5" />
            Rules
          </Link>
          <h2 className="text-xl font-medium tracking-tight">{group ? group.name : "New rule group"}</h2>
          {group && (
            <p className="text-sm text-muted-foreground">
              Used by {group.events} {group.events === 1 ? "event or track" : "events and tracks"}, last saved {formatWhen(group.updatedAt)}
            </p>
          )}
        </div>
        {group && (
          <Button
            variant="ghost"
            disabled={busy !== null}
            className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            onClick={remove}
          >
            {busy === "delete" ? <Loader2 className="animate-spin" /> : <Trash2 />}
            Remove
          </Button>
        )}
      </motion.div>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <motion.div variants={riseChild} className="space-y-4">
          <div className="divide-y overflow-hidden rounded-2xl border bg-card shadow-sm">
            <section className="px-5 py-4">
              <FloatingField
                id="group-name"
                label="Name"
                required
                {...check.flag("group-name")}
                wrapperClassName={check.shake("group-name")}
                value={name}
                maxLength={EVENT_LIMITS.name}
                onChange={(e) => setName(e.target.value)}
              />
            </section>
            <section className="flex flex-wrap items-center gap-2 px-5 py-2.5 text-sm">
              Matches someone who meets
              <Select
                aria-label="Match"
                value={match}
                onChange={(e) => setMatch(e.target.value as RuleMatch)}
                className={`${INLINE_SELECT} w-auto`}
              >
                {RULE_MATCHES.map((m) => (
                  <option key={m} value={m}>
                    {MATCH_LABELS[m]}
                  </option>
                ))}
              </Select>
            </section>
            {rules.map((rule, i) => (
              <section key={rule.id} className={cn("space-y-2 px-5 py-3", check.shake(`rule-${rule.id}`))}>
                <div className="flex items-start gap-2">
                  <span
                    className={cn(
                      "mt-2 w-12 shrink-0 text-sm text-muted-foreground",
                      check.tried && missing.has(`rule-${rule.id}`) && "text-destructive",
                    )}
                  >
                    {i === 0 ? "Where" : match === "all" ? "and" : "or"}
                  </span>
                  <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
                    <Select
                      aria-label={`Rule ${i + 1} field`}
                      value={rule.field}
                      onChange={(e) => setField(rule, e.target.value)}
                      className={INLINE_SELECT}
                    >
                      {FIELD_IDS.map((f) => (
                        <option key={f} value={f}>
                          {EVENT_FIELDS[f].label}
                        </option>
                      ))}
                    </Select>
                    <Select
                      aria-label={`Rule ${i + 1} operator`}
                      value={rule.operator}
                      onChange={(e) => change(rule.id, { operator: e.target.value })}
                      className={INLINE_SELECT}
                    >
                      {operatorsFor(rule.field).map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove rule ${i + 1}`}
                    className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => setRules((list) => list.filter((r) => r.id !== rule.id))}
                  >
                    <X className="size-3.5" />
                  </Button>
                </div>
                <div className="pl-14">
                  <RuleValues rule={rule} index={i} onChange={(values) => change(rule.id, { values })} />
                </div>
              </section>
            ))}
            <div className="px-5 py-3">
              <Button
                variant="outline"
                disabled={rules.length >= EVENT_LIMITS.rules}
                onClick={() => setRules((list) => [...list, newRule()])}
              >
                <Plus />
                Add rule
              </Button>
            </div>
          </div>

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {notice && <p className="text-sm text-muted-foreground">{notice}</p>}

          <Button variant="brand" disabled={busy !== null} onClick={() => check.run(save)}>
            {busy === "save" ? <Loader2 className="animate-spin" /> : <Save />}
            {group ? "Save" : "Create rule group"}
          </Button>
        </motion.div>

        <motion.div variants={riseChild}>
          <MatchPreview match={match} rules={rules} complete={complete} />
        </motion.div>
      </div>
    </motion.div>
  );
}

type Preview = {
  total: number;
  people: { email: string; fullName: string; title: string; department: string; site: string }[];
  page: number;
  hasMore: boolean;
};

/**
 * Who the rules match now, a page of 100 at a time, refreshed as they change, and narrowed by a search of their
 * names, emails and titles. The count is everyone the rules match, whatever the search.
 */
function MatchPreview({ match, rules, complete }: { match: RuleMatch; rules: EventRule[]; complete: boolean }) {
  const [q, setQ] = useState("");
  const search = q.trim();
  const key = JSON.stringify({ match, rules, search });
  // A change to the rules or the search starts again at page 1.
  const [paging, setPaging] = useState({ key, page: 1 });
  const page = paging.key === key ? paging.page : 1;
  const setPage = (next: number) => setPaging({ key, page: next });
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!complete || rules.length === 0) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch("/api/event-settings/rule-groups/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ match, rules, page, q: search }),
          signal: ctrl.signal,
        });
        if (res.ok) setPreview(await res.json());
      } catch {
        // Aborted by the next change, or offline: the preview stays as it was.
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 400);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
    // `key` stands for match and rules.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, page, complete]);

  return (
    <div className="divide-y overflow-hidden rounded-2xl border bg-card shadow-sm">
      <div className="flex items-center justify-between gap-2 px-5 py-2.5 text-sm">
        <span className="font-medium">
          {preview && complete && rules.length > 0
            ? `${preview.total.toLocaleString()} ${preview.total === 1 ? "person matches" : "people match"}`
            : "Matches"}
        </span>
        {loading && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
      </div>
      {complete && rules.length > 0 && (
        <div className="relative px-5 py-2">
          <Search className="pointer-events-none absolute top-1/2 left-7.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Search the people the rules match"
            placeholder="Search by name, email or title"
            value={q}
            maxLength={200}
            onChange={(e) => setQ(e.target.value)}
            className="h-8 pl-7"
          />
        </div>
      )}
      {!complete || rules.length === 0 ? (
        <p className="px-5 py-6 text-center text-sm text-muted-foreground">
          {rules.length === 0 ? "No rules: matches nobody." : "Give every rule a value to see who it matches."}
        </p>
      ) : (
        <>
          <ul className="max-h-[32rem] divide-y overflow-y-auto">
            {preview?.people.map((p) => (
              <li key={p.email} className="px-5 py-2 text-sm">
                <div className="font-medium">{p.fullName}</div>
                <div className="truncate text-xs text-muted-foreground">{[p.title, p.department, p.site].filter(Boolean).join(" · ")}</div>
              </li>
            ))}
            {preview && preview.people.length === 0 && (
              <li className="px-5 py-6 text-center text-sm text-muted-foreground">{search ? "Nobody matching that search." : "Nobody."}</li>
            )}
          </ul>
          {preview && (preview.page > 1 || preview.hasMore) && (
            <div className="flex items-center justify-between px-5 py-2 text-sm">
              <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <span className="text-muted-foreground">Page {page}</span>
              <Button variant="ghost" size="sm" disabled={!preview.hasMore} onClick={() => setPage(page + 1)}>
                Next
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
