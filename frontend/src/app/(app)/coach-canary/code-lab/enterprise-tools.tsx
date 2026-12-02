"use client";

/**
 * The enterprise tools the Enterprise Developer spends the sprint in, each a
 * pretend copy of the kind of system a big company runs: an email inbox, the
 * Platform Team's wiki of build errors, a ServiceNow-style incident form and
 * its record, a Jira-style create screen, and a phone showing a text. All of
 * it is drawn here and none of it sends anything.
 */

import { useState, type ReactNode } from "react";
import { AlertTriangle, BookOpen, Check, ChevronRight, Inbox, MessageSquare, Search, Send, Ticket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { WIKI, fieldOk, formComplete, type Field, type WikiEntry } from "@/lib/mimir/enterprise-dev/scenario";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------- email

export type Email = {
  id: string;
  fromName: string;
  from: string;
  to: string;
  subject: string;
  /** When it arrived, as the inbox shows it. */
  when: string;
  body: ReactNode;
  /** Sent by the player rather than to them. */
  sent?: boolean;
};

/** An inbox, newest first, with the message that is open beside it and room under it for a reply. */
export function MailWindow({
  emails,
  openId,
  onOpen,
  children,
}: {
  emails: Email[];
  openId: string;
  onOpen: (id: string) => void;
  children?: ReactNode;
}) {
  const open = emails.find((e) => e.id === openId) ?? emails[0];
  return (
    <div className="grid overflow-hidden rounded-xl border bg-background md:grid-cols-[18rem_minmax(0,1fr)] max-md:divide-y md:divide-x">
      <div className="min-w-0">
        <div className="flex items-center gap-2 border-b bg-muted/50 px-4 py-2 text-xs font-medium">
          <Inbox className="size-3.5" />
          Inbox
        </div>
        <ul className="max-h-96 divide-y overflow-y-auto">
          {[...emails].reverse().map((e) => (
            <li key={e.id}>
              <button
                type="button"
                onClick={() => onOpen(e.id)}
                className={cn(
                  "block w-full cursor-pointer px-4 py-2.5 text-left text-xs transition-colors hover:bg-muted/40",
                  e.id === open?.id && "bg-brand-subtle/60",
                )}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate font-medium">{e.sent ? `To: ${e.to}` : e.fromName}</span>
                  <span className="shrink-0 text-muted-foreground">{e.when}</span>
                </span>
                <span className="block truncate text-muted-foreground">{e.subject}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      {open && (
        <div className="min-w-0">
          <div className="space-y-1 border-b px-5 py-3">
            <h3 className="font-medium">{open.subject}</h3>
            <p className="text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{open.fromName}</span> &lt;{open.from}&gt; to {open.to} · {open.when}
            </p>
          </div>
          <div className="space-y-3 px-5 py-4 text-sm">{open.body}</div>
          {children && <div className="border-t px-5 py-4">{children}</div>}
        </div>
      )}
    </div>
  );
}

/** A reply or a new message: who it goes to, a subject, and the text. Sent only once `ok` says the text will do. */
export function Compose({
  to,
  subject,
  initial = "",
  placeholder,
  ok = (v) => v.trim().length > 0,
  onSend,
}: {
  to: string;
  subject: string;
  initial?: string;
  placeholder?: string;
  ok?: (text: string) => boolean;
  onSend: (text: string) => void;
}) {
  const [text, setText] = useState(initial);
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok(text)) onSend(text.trim());
      }}
    >
      <div className="grid gap-1 text-xs text-muted-foreground">
        <span>
          To: <span className="text-foreground">{to}</span>
        </span>
        <span>
          Subject: <span className="text-foreground">{subject}</span>
        </span>
      </div>
      <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} placeholder={placeholder} autoFocus />
      <div className="flex justify-end">
        <Button type="submit" variant="brand" disabled={!ok(text)}>
          <Send />
          Send
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- wiki

/**
 * The Platform Team's "Common build errors" page. Every entry opens to its
 * fix, and none of them is the error that failed. After `nudgeAfter` of them
 * have been opened, the way out at the top lights up.
 */
export function BuildErrorWiki({ nudgeAfter, onGiveUp, nudge }: { nudgeAfter: number; onGiveUp: () => void; nudge: ReactNode }) {
  const [q, setQ] = useState("");
  const [opened, setOpened] = useState<string[]>([]);
  const [openCode, setOpenCode] = useState<string | null>(null);
  const showNudge = opened.length >= nudgeAfter;
  const needle = q.trim().toLowerCase();
  const entries = needle ? WIKI.filter((w) => `${w.code} ${w.title} ${w.symptom} ${w.appliesTo}`.toLowerCase().includes(needle)) : WIKI;

  return (
    <div className="overflow-hidden rounded-xl border bg-background">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-muted/50 px-5 py-2 text-xs text-muted-foreground">
        <BookOpen className="size-3.5" />
        <span>Wiki</span>
        <ChevronRight className="size-3" />
        <span>Platform Engineering</span>
        <ChevronRight className="size-3" />
        <span>Build</span>
        <ChevronRight className="size-3" />
        <span className="text-foreground">Common build errors (v7, DRAFT)</span>
      </div>
      <div className="space-y-4 px-5 py-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-lg font-medium">Common build errors and how to fix them</h3>
          <span className="text-xs text-muted-foreground">Last updated 14 months ago by a former employee</span>
        </div>

        <button
          type="button"
          onClick={onGiveUp}
          className={cn(
            "flex w-full cursor-pointer items-center gap-3 rounded-lg border px-4 py-2.5 text-left text-sm transition-all",
            showNudge
              ? "animate-pulse border-amber-500 bg-amber-500/15 font-medium ring-2 ring-amber-500/50 motion-reduce:animate-none"
              : "bg-muted/30 hover:bg-muted/60",
          )}
        >
          <Ticket className="size-4 shrink-0 text-brand" />
          My issue isn’t shown. Create a ticket.
        </button>

        {showNudge && nudge}

        <label className="relative block max-w-md">
          <span className="sr-only">Search the page</span>
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search error codes" className="pl-8 font-mono text-xs" />
        </label>

        <div className="divide-y rounded-lg border">
          {entries.length === 0 && <p className="px-4 py-3 text-sm text-muted-foreground">No error codes match that search.</p>}
          {entries.map((w) => (
            <WikiRow
              key={w.code}
              entry={w}
              open={openCode === w.code}
              onToggle={() => {
                setOpenCode(openCode === w.code ? null : w.code);
                setOpened((o) => (o.includes(w.code) ? o : [...o, w.code]));
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function WikiRow({ entry, open, onToggle }: { entry: WikiEntry; open: boolean; onToggle: () => void }) {
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full cursor-pointer items-center gap-3 px-4 py-2 text-left text-sm transition-colors hover:bg-muted/40"
      >
        <ChevronRight className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
        <code className="w-40 shrink-0 truncate text-xs font-medium text-brand">{entry.code}</code>
        <span className="min-w-0 grow truncate">{entry.title}</span>
        <span className="shrink-0 text-xs text-muted-foreground max-sm:hidden">{entry.updated}</span>
      </button>
      {open && (
        <div className="space-y-2 bg-muted/20 px-4 py-3 pl-11 text-sm">
          <pre className="overflow-x-auto rounded bg-zinc-950 px-3 py-2 font-mono text-[11px] text-zinc-200">{entry.symptom}</pre>
          <p>
            <span className="text-muted-foreground">Applies to:</span> {entry.appliesTo}
          </p>
          <ol className="list-decimal space-y-0.5 pl-5 marker:text-muted-foreground">
            {entry.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- forms

const SELECT =
  "h-9 w-full min-w-0 cursor-pointer rounded-md border border-input bg-transparent px-2.5 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30";

/**
 * A ticket form, in the look of the system it pretends to be, beside a guide
 * to what goes in each field that ticks off as it is filled in. A field the
 * guide has no answer for shows `shrug` instead. Submit waits until the form
 * is complete.
 */
export function TicketForm({
  look,
  heading,
  number,
  fields,
  shrug,
  submitLabel,
  onSubmit,
}: {
  look: "servicenow" | "jira";
  heading: string;
  number: string;
  fields: Field[];
  shrug?: string;
  submitLabel: string;
  onSubmit: (values: Record<string, string>) => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const value = (f: Field) => values[f.id] ?? f.fixed ?? "";
  const complete = formComplete(fields, values);
  const jira = look === "jira";

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <form
        className={cn("overflow-hidden rounded-xl border bg-background", jira && "border-sky-600/30")}
        onSubmit={(e) => {
          e.preventDefault();
          if (complete) onSubmit(values);
        }}
      >
        <div
          className={cn(
            "flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5 text-sm",
            jira ? "bg-sky-700 text-white" : "bg-slate-700 text-slate-50",
          )}
        >
          <span className="font-semibold">{jira ? "Jira" : "ServiceNow"}</span>
          <span className="opacity-70">{jira ? "DPLY · Deployment Requests" : "Globalcorp IT Service Portal"}</span>
          <span className="ml-auto font-mono text-xs opacity-80">{number}</span>
        </div>
        <div className="border-b px-5 py-2.5 text-sm font-medium">{heading}</div>
        <div className="grid gap-x-6 gap-y-3 px-5 py-4 md:grid-cols-2">
          {fields.map((f) => (
            <label
              key={f.id}
              className={cn(
                "grid gap-1 text-sm",
                !jira && "md:grid-cols-[9rem_minmax(0,1fr)] md:items-center md:gap-3",
                f.kind === "textarea" && "md:col-span-2",
              )}
            >
              <span className={cn("text-xs font-medium text-muted-foreground", !jira && "md:text-right")}>
                {f.fixed === undefined && <span className="text-red-600">* </span>}
                {f.label}
              </span>
              {f.fixed !== undefined ? (
                <Input value={f.fixed} readOnly disabled />
              ) : f.kind === "select" ? (
                <select className={SELECT} value={value(f)} onChange={(e) => setValues((v) => ({ ...v, [f.id]: e.target.value }))}>
                  <option value="">-- None --</option>
                  {f.options!.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              ) : f.kind === "textarea" ? (
                <Textarea rows={3} value={value(f)} onChange={(e) => setValues((v) => ({ ...v, [f.id]: e.target.value }))} />
              ) : (
                <Input value={value(f)} onChange={(e) => setValues((v) => ({ ...v, [f.id]: e.target.value }))} />
              )}
            </label>
          ))}
        </div>
        <div className="flex justify-end border-t px-5 py-3">
          <Button
            type="submit"
            variant={jira ? "default" : "brand"}
            disabled={!complete}
            className={cn(jira && "bg-sky-700 text-white hover:bg-sky-700/90")}
          >
            {submitLabel}
          </Button>
        </div>
      </form>

      <aside className="h-fit divide-y overflow-hidden rounded-xl border bg-card text-sm max-xl:order-first xl:sticky xl:top-40">
        <div className="px-4 py-2.5 font-medium">What to enter</div>
        {fields
          .filter((f) => f.fixed === undefined)
          .map((f) => {
            const done = fieldOk(f, value(f));
            return (
              <div key={f.id} className="flex items-start gap-2.5 px-4 py-2">
                <span
                  className={cn(
                    "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border",
                    done
                      ? "border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-500"
                      : "border-muted-foreground/40",
                  )}
                >
                  {done && <Check className="size-3" strokeWidth={3} />}
                </span>
                <span className="min-w-0">
                  <span className="block text-xs text-muted-foreground">{f.label}</span>
                  {f.guide ? (
                    <span className="block font-mono text-xs wrap-break-word">{f.guide}</span>
                  ) : (
                    <span className="block text-xs italic">{shrug ?? "Anything will do."}</span>
                  )}
                </span>
              </div>
            );
          })}
      </aside>
    </div>
  );
}

/** A ServiceNow-style incident record as it sits after being sent, with its state and who has it. */
export function IncidentRecord({
  number,
  short,
  group,
  state,
  assignee,
  opened,
  updates,
}: {
  number: string;
  short: string;
  group: string;
  state: string;
  assignee: string | null;
  opened: string;
  updates: string[];
}) {
  return (
    <div className="overflow-hidden rounded-xl border bg-background text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-slate-700 px-5 py-2.5 text-slate-50">
        <span className="font-semibold">ServiceNow</span>
        <span className="opacity-70">Incident</span>
        <span className="ml-auto font-mono text-xs opacity-80">{number}</span>
      </div>
      <div className="divide-y">
        {(
          [
            ["Short description", short],
            ["State", state],
            ["Assignment group", group],
            ["Assigned to", assignee ?? "(unassigned to team member)"],
            ["Opened", opened],
          ] as const
        ).map(([label, v]) => (
          <div key={label} className="flex gap-3 px-5 py-2">
            <span className="w-36 shrink-0 text-xs text-muted-foreground">{label}</span>
            <span className={cn("min-w-0", v.startsWith("(") && "text-amber-700 italic dark:text-amber-400")}>{v}</span>
          </div>
        ))}
        <div className="space-y-1 px-5 py-3">
          <span className="text-xs text-muted-foreground">Activity</span>
          <ul className="space-y-1">
            {updates.map((u, k) => (
              <li key={k} className="flex gap-2 text-xs">
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-muted-foreground/50" />
                {u}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- phone

/** A phone, lit up with a text that has just arrived. */
export function PhoneText({ from, time, text, children }: { from: string; time: string; text: string; children?: ReactNode }) {
  return (
    <div className="mx-auto w-72 animate-[phone-in_0.5s_ease-out] rounded-[2.5rem] border-8 border-zinc-900 bg-zinc-900 shadow-2xl motion-reduce:animate-none">
      <div className="space-y-3 rounded-[2rem] bg-zinc-100 px-4 pt-3 pb-5 text-zinc-900">
        <div className="flex justify-between text-[11px] font-medium">
          <span>{time}</span>
          <span className="h-4 w-16 rounded-full bg-zinc-900" aria-hidden />
          <span>5G</span>
        </div>
        <div className="flex items-center gap-2 border-b border-zinc-300 pb-2 text-xs font-medium">
          <MessageSquare className="size-4 text-emerald-600" />
          {from}
        </div>
        <div className="flex gap-1.5">
          <AlertTriangle className="mt-1 size-4 shrink-0 text-red-600" />
          <p className="rounded-2xl rounded-tl-sm bg-white px-3 py-2 text-sm shadow-sm">{text}</p>
        </div>
        {children}
      </div>
    </div>
  );
}
