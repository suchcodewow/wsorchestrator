"use client";

/**
 * A rule's values, as the field takes them: chips for text and people, with
 * suggestions from the employee list; Yes or No; or one date.
 */

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { EmployeeMatches, useEmployeeSearch } from "@/components/employee-picker";
import { INLINE_SELECT } from "@/components/ui/inline-select";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { useAnchoredToParent } from "@/components/use-anchored";
import { SEARCH_DEBOUNCE_MS } from "@/components/use-debounced-search";
import { EVENT_LIMITS, type EventRule } from "@/db/schema";
import { YES_NO, fieldOf } from "@/lib/events/fields";

const LOOKS_LIKE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function RuleValues({ rule, index, onChange }: { rule: EventRule; index: number; onChange: (values: string[]) => void }) {
  const kind = fieldOf(rule.field)?.kind ?? "text";
  const label = `Rule ${index + 1} values`;

  if (kind === "yesno") {
    return (
      <Select
        aria-label={label}
        value={rule.values[0] ?? ""}
        onChange={(e) => onChange(e.target.value ? [e.target.value] : [])}
        className={`${INLINE_SELECT} w-32`}
      >
        <option value="">Pick one</option>
        {YES_NO.map((v) => (
          <option key={v} value={v}>
            {v}
          </option>
        ))}
      </Select>
    );
  }
  if (kind === "date") {
    return (
      <Input
        type="date"
        aria-label={label}
        value={rule.values[0] ?? ""}
        onChange={(e) => onChange(e.target.value ? [e.target.value] : [])}
        className="w-44"
      />
    );
  }
  return <ChipValues rule={rule} label={label} people={kind === "person" || kind === "chain"} onChange={onChange} />;
}

function ChipValues({
  rule,
  label,
  people,
  onChange,
}: {
  rule: EventRule;
  label: string;
  people: boolean;
  onChange: (values: string[]) => void;
}) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [names, setNames] = useState<Record<string, string>>({});
  const q = text.trim();
  const full = rule.values.length >= EVENT_LIMITS.values;
  const employees = useEmployeeSearch(q, people && open && q.length > 0);
  const suggestions = useFieldValues(rule.field, q, !people && open && rule.operator !== "contains" && rule.operator !== "not_contains");

  function add(value: string, name?: string) {
    const v = value.trim();
    if (!v || full) return;
    if (people && !LOOKS_LIKE_EMAIL.test(v)) return;
    const key = people ? v.toLowerCase() : v;
    if (!rule.values.some((x) => x.toLowerCase() === key.toLowerCase())) onChange([...rule.values, key]);
    if (name) setNames((n) => ({ ...n, [key]: name }));
    setText("");
    employees.clear();
  }

  return (
    <div className="space-y-2">
      {rule.values.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {rule.values.map((v) => (
            <span key={v} className="inline-flex items-center gap-1 rounded-full border bg-muted/40 py-0.5 pr-1 pl-2.5 text-xs">
              {names[v] ?? v}
              <button
                type="button"
                aria-label={`Remove ${names[v] ?? v}`}
                className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => onChange(rule.values.filter((x) => x !== v))}
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="relative max-w-md">
        <Input
          aria-label={label}
          value={text}
          disabled={full}
          maxLength={EVENT_LIMITS.value}
          autoComplete="off"
          spellCheck={false}
          placeholder={
            people
              ? "Name or email, then Enter"
              : rule.operator === "contains" || rule.operator === "not_contains"
                ? "Any part of it, then Enter"
                : "A value, then Enter"
          }
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add(text);
            }
            if (e.key === "Escape") setOpen(false);
          }}
        />
        {open && people && q.length > 0 && <EmployeeMatches matches={employees.matches} onChoose={(p) => add(p.email, p.fullName)} />}
        {open && !people && (
          <ValueSuggestions values={suggestions.filter((s) => !rule.values.includes(s.value))} onChoose={(v) => add(v)} />
        )}
      </div>
    </div>
  );
}

/** The values a text field holds across the employee list, most common first, matching `q`. */
function useFieldValues(field: string, q: string, enabled: boolean) {
  const [values, setValues] = useState<{ value: string; count: number }[]>([]);
  useEffect(() => {
    if (!enabled) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/event-settings/fields/${field}?${new URLSearchParams({ q })}`, { signal: ctrl.signal });
        const body = res.ok ? ((await res.json()) as { values?: { value: string; count: number }[] }) : null;
        setValues(body?.values ?? []);
      } catch {
        // Aborted by the next keystroke, or offline: the list stays as it was.
      }
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [field, q, enabled]);
  return values;
}

function ValueSuggestions({ values, onChoose }: { values: { value: string; count: number }[]; onChoose: (value: string) => void }) {
  const shown = values.slice(0, 12);
  const ref = useAnchoredToParent<HTMLUListElement>(shown.length > 0);
  if (shown.length === 0) return null;
  return (
    <ul ref={ref} className="absolute top-0 left-0 z-20 overflow-y-auto rounded-md border bg-popover shadow-md">
      {shown.map((v) => (
        <li key={v.value}>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChoose(v.value)}
            className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm transition-colors hover:bg-muted/50"
          >
            <span className="truncate">{v.value}</span>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{v.count.toLocaleString()}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
