"use client";

/**
 * The enterprise tools the Enterprise Developer spends the sprint in, each a
 * pretend copy of the kind of system a big company runs: an email inbox, the
 * Platform Team's wiki of build errors, a ServiceNow-style incident form and
 * its record, a Jira-style create screen, and a phone showing a text. All of
 * it is drawn here and none of it sends anything.
 */

import { Button } from "@/components/ui/button";
import { FloatingField, FloatingSelect, FloatingTextarea } from "@/components/ui/floating-field";
import { Select } from "@/components/ui/select";
import { useRequiredCheck } from "@/components/use-required-check";
import { Input } from "@/components/ui/input";
import { WIKI, type Field, type WikiEntry } from "@/lib/mimir/enterprise-dev/scenario";
import { cn } from "@/lib/utils";
import { AlertTriangle, BookOpen, ChevronRight, Inbox, MessageSquare, Search, Send, Ticket } from "lucide-react";
import { useState, type ReactNode } from "react";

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
      <FloatingTextarea
        id="compose-text"
        label={placeholder ?? "Message"}
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={4}
        autoFocus
      />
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
          <h3 className="text-lg font-medium">Help articles published by the Platform Engineering Team</h3>
          <span className="text-xs text-muted-foreground">Last updated 14 months ago by Milton(deactivated account)</span>
        </div>

        {showNudge && nudge}

        <label className="relative block max-w-md">
          <span className="sr-only">Search the page</span>
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search help articles" className="pl-8 font-mono text-xs" />
        </label>

        <div className="divide-y rounded-lg border">
          {/* Always first, whatever is searched for: the way out of the list, which none of the codes below lead to. */}
          <button
            type="button"
            onClick={onGiveUp}
            className={cn(
              "flex w-full cursor-pointer items-center gap-3 px-4 py-2 text-left text-sm transition-colors",
              showNudge
                ? "animate-pulse bg-amber-500/15 font-medium ring-2 ring-amber-500/50 ring-inset motion-reduce:animate-none"
                : "hover:bg-muted/40",
            )}
          >
            <Ticket className="size-3.5 shrink-0 text-brand" />
            <code className="w-40 shrink-0 truncate text-xs font-medium text-brand">OTHER</code>
            <span className="min-w-0 grow truncate">My issue isn’t listed. Create a ticket.</span>
          </button>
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

// A late-90s Windows dialog, in Visual Studio's days, for the system that never got updated. It stays light whatever the theme.
const RAISED = "shadow-[inset_-1px_-1px_#0a0a0a,inset_1px_1px_#fff,inset_-2px_-2px_#808080,inset_2px_2px_#dfdfdf]";
const PRESSED = "active:shadow-[inset_-1px_-1px_#fff,inset_1px_1px_#0a0a0a,inset_-2px_-2px_#dfdfdf,inset_2px_2px_#808080]";
const SUNKEN = "shadow-[inset_-1px_-1px_#fff,inset_1px_1px_#808080,inset_-2px_-2px_#dfdfdf,inset_2px_2px_#0a0a0a]";
const CLASSIC_CONTROL = cn(
  "block w-full rounded-none border-0 bg-white px-1.5 text-[13px] text-black outline-none",
  SUNKEN,
  "aria-invalid:outline-2 aria-invalid:outline-red-600",
);

/** A word with its first letter underlined, as old menus and labels did for the keyboard. */
function Accel({ text }: { text: string }) {
  return (
    <>
      <u>{text.slice(0, 1)}</u>
      {text.slice(1)}
    </>
  );
}

function ClassicButton({ className, ...props }: React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      {...props}
      className={cn("min-h-6 bg-[#c0c0c0] px-4 py-0.5 text-[13px] text-black", RAISED, PRESSED, className)}
    />
  );
}

function ClassicField({
  f,
  value,
  set,
  check,
}: {
  f: Field;
  value: string;
  set: (text: string) => void;
  check: ReturnType<typeof useRequiredCheck>;
}) {
  const id = `ticket-${f.id}`;
  const fixed = f.fixed !== undefined;
  return (
    <div className={cn("grid grid-cols-[11rem_minmax(0,1fr)] gap-2", f.kind === "textarea" ? "items-start" : "items-center")}>
      <label htmlFor={id} className={cn("text-right", f.kind === "textarea" && "pt-0.5")}>
        <Accel text={f.label} />
        {!fixed && <span className="text-red-700"> *</span>}
      </label>
      <div className={check.shake(f.id)}>
        {fixed ? (
          <input id={id} value={f.fixed} readOnly disabled className={cn(CLASSIC_CONTROL, "h-6 bg-[#d4d0c8] text-[#404040]")} />
        ) : f.kind === "select" ? (
          <Select
            id={id}
            value={value}
            onChange={(e) => set(e.target.value)}
            {...check.flag(f.id)}
            className="h-6 rounded-none border-0 bg-white px-1.5 text-[13px] text-black shadow-[inset_-1px_-1px_#fff,inset_1px_1px_#808080,inset_-2px_-2px_#dfdfdf,inset_2px_2px_#0a0a0a] aria-invalid:outline-2 aria-invalid:outline-red-600"
          >
            <option value="">-- None --</option>
            {f.options!.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </Select>
        ) : f.kind === "textarea" ? (
          <textarea
            id={id}
            rows={3}
            value={value}
            onChange={(e) => set(e.target.value)}
            {...check.flag(f.id)}
            className={cn(CLASSIC_CONTROL, "py-1")}
          />
        ) : (
          <input id={id} value={value} onChange={(e) => set(e.target.value)} {...check.flag(f.id)} className={cn(CLASSIC_CONTROL, "h-6")} />
        )}
      </div>
    </div>
  );
}

function ClassicWindow({
  heading,
  number,
  fields,
  value,
  set,
  check,
  yuck,
  submitLabel,
  onSubmit,
}: {
  heading: string;
  number: string;
  fields: Field[];
  value: (f: Field) => string;
  set: (id: string, text: string) => void;
  check: ReturnType<typeof useRequiredCheck>;
  /** Shown beside the main button when there is something to give up on. */
  yuck: ReactNode;
  submitLabel: string;
  onSubmit: () => void;
}) {
  return (
    <form
      className={cn(
        "bg-[#c0c0c0] p-0.5 font-[Tahoma,'MS_Sans_Serif',Arial,sans-serif] text-[13px] text-black [color-scheme:light]",
        RAISED,
      )}
      onSubmit={check.submit(onSubmit)}
    >
      <div className="flex items-center gap-1.5 bg-linear-to-r from-[#000080] to-[#1084d0] px-1 py-0.5 text-white">
        <span className="size-4 shrink-0 bg-[#c0c0c0] text-center text-[11px] leading-4 font-bold text-[#000080]" aria-hidden>
          J
        </span>
        <span className="truncate font-bold">Jira - DPLY · Deployment Requests - [{number}]</span>
        <span className="ml-auto flex gap-0.5" aria-hidden>
          {["_", "□", "×"].map((g, k) => (
            <span
              key={g}
              className={cn("size-4 bg-[#c0c0c0] text-center text-[11px] leading-4 font-bold text-black", RAISED, k === 2 && "ml-0.5")}
            >
              {g}
            </span>
          ))}
        </span>
      </div>
      <div className="flex gap-3 px-1.5 py-0.5" aria-hidden>
        {["File", "Edit", "View", "Issue", "Tools", "Window", "Help"].map((m) => (
          <span key={m}>
            <Accel text={m} />
          </span>
        ))}
      </div>
      <div className="mx-1 mb-1 space-y-2 border-t border-t-[#808080] pt-2 shadow-[0_-1px_#fff]">
        <fieldset className="mx-1 space-y-2 border border-[#808080] px-3 pt-1 pb-3 shadow-[1px_1px_#fff,inset_1px_1px_#fff]">
          <legend className="px-1">{heading}</legend>
          {fields.map((f) => (
            <ClassicField key={f.id} f={f} value={value(f)} set={(text) => set(f.id, text)} check={check} />
          ))}
        </fieldset>
        <div className="flex flex-wrap items-center justify-end gap-2 px-1 pb-1">
          {yuck}
          <ClassicButton type="submit" className="min-w-24 outline-1 outline-black">
            {submitLabel}
          </ClassicButton>
        </div>
        <div className="flex gap-0.5 px-0.5" aria-hidden>
          <span className={cn("grow px-2 py-0.5", SUNKEN)}>Ready</span>
          <span className={cn("px-2 py-0.5", SUNKEN)}>{number}</span>
        </div>
      </div>
    </form>
  );
}

/**
 * A ticket form, in the look of the system it pretends to be, beside a guide
 * to what goes in each field. A field the guide has no answer for shows
 * `shrug` instead. Submit is always clickable; with a field still empty it
 * marks that field red and shakes it, and anything entered counts.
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
  // Anything entered will do: a field is only missing while it is empty, and a click on Submit then marks it red.
  const missing = new Set(fields.filter((f) => f.fixed === undefined && !value(f).trim()).map((f) => f.id));
  const check = useRequiredCheck(missing);
  const jira = look === "jira";
  /** Fills every open field: what the guide knows, the lowest impact and urgency, a cry for help, and the first group on the list. */
  const autofill = () => {
    const next: Record<string, string> = {};
    for (const f of fields) {
      if (f.fixed !== undefined) continue;
      const low = f.options?.find((o) => o.includes("Low"));
      next[f.id] =
        f.id === "impact" || f.id === "urgency"
          ? (low ?? f.options![0])
          : f.id === "short"
            ? "My build failed HEEELP"
            : f.id === "description"
              ? "My build failed and I have been trying to solve this for days.  Please just help me so I can go home."
              : (f.guide ?? f.options?.[0] ?? "Anything");
    }
    setValues(next);
  };

  const yuck =
    check.tried && missing.size > 0 ? (
      jira ? (
        <ClassicButton onClick={autofill}>YUCK! I GET it. This SUCKS. Autofill this form with anything so I can move on.</ClassicButton>
      ) : (
        <Button type="button" variant="outline" onClick={autofill}>
          YUCK! I GET it. This SUCKS. Autofill this form with anything so I can move on.
        </Button>
      )
    ) : null;

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
      {jira ? (
        <ClassicWindow
          heading={heading}
          number={number}
          fields={fields}
          value={value}
          set={(id, text) => setValues((v) => ({ ...v, [id]: text }))}
          check={check}
          yuck={yuck}
          submitLabel={submitLabel}
          onSubmit={() => onSubmit(values)}
        />
      ) : (
        <form className="overflow-hidden rounded-xl border bg-background" onSubmit={check.submit(() => onSubmit(values))}>
          <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5 text-sm", "bg-slate-700 text-slate-50")}>
            <span className="font-semibold">ServiceNow</span>
            <span className="opacity-70">Globalcorp IT Service Portal</span>
            <span className="ml-auto font-mono text-xs opacity-80">{number}</span>
          </div>
          <div className="border-b px-5 py-2.5 text-sm font-medium">{heading}</div>
          <div className="grid gap-x-6 gap-y-3 px-5 py-4 md:grid-cols-2">
            {fields.map((f) => {
              const id = `ticket-${f.id}`;
              const label = `${f.fixed === undefined ? "* " : ""}${f.label}`;
              const set = (text: string) => setValues((v) => ({ ...v, [f.id]: text }));
              return f.fixed !== undefined ? (
                <FloatingField key={f.id} id={id} label={label} value={f.fixed} readOnly disabled />
              ) : f.kind === "select" ? (
                <FloatingSelect
                  key={f.id}
                  id={id}
                  label={label}
                  value={value(f)}
                  onChange={(e) => set(e.target.value)}
                  {...check.flag(f.id)}
                  wrapperClassName={check.shake(f.id)}
                >
                  <option value="">-- None --</option>
                  {f.options!.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </FloatingSelect>
              ) : f.kind === "textarea" ? (
                <FloatingTextarea
                  key={f.id}
                  id={id}
                  label={label}
                  rows={3}
                  value={value(f)}
                  onChange={(e) => set(e.target.value)}
                  {...check.flag(f.id)}
                  wrapperClassName={cn("md:col-span-2", check.shake(f.id))}
                />
              ) : (
                <FloatingField
                  key={f.id}
                  id={id}
                  label={label}
                  value={value(f)}
                  onChange={(e) => set(e.target.value)}
                  {...check.flag(f.id)}
                  wrapperClassName={check.shake(f.id)}
                />
              );
            })}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2 border-t px-5 py-3">
            {yuck}
            <Button type="submit" variant="brand">
              {submitLabel}
            </Button>
          </div>
        </form>
      )}

      <aside className="h-fit divide-y overflow-hidden rounded-xl border bg-card text-sm max-xl:order-first xl:sticky xl:top-40">
        <div className="px-4 py-2.5 font-medium">Psst... here’s what you know</div>
        {fields
          .filter((f) => f.fixed === undefined && !f.unlisted)
          .map((f) => {
            return (
              <div key={f.id} className="px-4 py-2">
                <span className="block text-xs text-muted-foreground">{f.label}</span>
                {f.guide ? (
                  <span className="block font-mono text-xs wrap-break-word">{f.guide}</span>
                ) : (
                  <span className="block text-xs italic">{shrug ?? "Anything will do."}</span>
                )}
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
