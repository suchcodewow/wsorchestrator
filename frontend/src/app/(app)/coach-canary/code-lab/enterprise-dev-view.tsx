"use client";

/**
 * Day in the Life: Enterprise Developer, meant for after the Developer
 * experience. The same kind of change, made at Globalcorp: branch, one edit,
 * commit, push and a pull request, all on the first day. Then the Platform
 * Team's build fails with a code nobody documents, and the rest of the sprint
 * goes on the wiki, two ServiceNow tickets, emails, and a deployment request
 * in Jira, with a sprint timeline along the top counting the business days
 * until it turns red. It ends as the next sprint starts, already behind, with
 * a text calling the developer into a war room. Nothing leaves the browser
 * and nothing is kept: closing the window starts again.
 */

import { Button } from "@/components/ui/button";
import { FloatingField, FloatingTextarea } from "@/components/ui/floating-field";
import { useRequiredCheck } from "@/components/use-required-check";
import { cleanBranchName, fakeHash } from "@/lib/mimir/code-lab/scenario";
import {
  BUILD_LOG,
  BUILD_STACK,
  DAYS,
  DAYS_BEHIND,
  ERROR_CODE,
  FILE,
  FIRST_TICKET,
  JIRA_KEY,
  JIRA_WAITS,
  NEXT_CYCLE_DAY,
  REPO,
  RIGHT_GROUP,
  SECOND_TICKET,
  START_CODE,
  SUGGESTED_BRANCH,
  TASKS,
  TICKET,
  firstTicketFields,
  jiraFields,
  longDateOf,
  secondTicketFields,
  shortDateOf,
  sprintOf,
} from "@/lib/mimir/enterprise-dev/scenario";
import { cn } from "@/lib/utils";
import {
  ArrowRight,
  Check,
  CircleDashed,
  Clock,
  CloudUpload,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  Hourglass,
  Loader2,
  Mail,
  Phone,
  Rocket,
  RotateCcw,
  Ticket,
  Timer,
  UserRoundCog,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { CodeEditor } from "./code-editor";
import { BrowserFrame, StepCard, Terminal, type LogLine } from "./code-lab-view";
import "./code-lab.css";
import { DiffView } from "./diff-view";
import "./enterprise-dev.css";
import { BuildErrorWiki, Compose, IncidentRecord, MailWindow, PhoneText, TicketForm, type Email } from "./enterprise-tools";
import { recordRun } from "./record-run";
import { SprintTimeline } from "./sprint-timeline";

type Stage =
  | "branch"
  | "edit"
  | "commit"
  | "push"
  | "pr"
  | "review"
  | "queued"
  | "failed"
  | "wiki"
  | "ticket1"
  | "waiting"
  | "email-platform"
  | "ticket-number"
  | "ticket-wrong"
  | "ticket2"
  | "retry"
  | "jira"
  | "jira-wait"
  | "deployed"
  | "next-cycle";

const PR_NUMBER = 3187;
const PLATFORM = { name: "Dana Okafor", email: "platform-team@globalcorp.com" };
const BOT = { name: "GCB Build Notifications", email: "gcb-noreply@globalcorp.com" };

/** What the timeline's marker says the day went on. */
function markerLabel(stage: Stage, day: number, warRoom: boolean): string {
  switch (stage) {
    case "branch":
    case "edit":
    case "commit":
    case "push":
    case "pr":
      return "Write code";
    case "review":
      return day < DAYS.approved ? "Waiting for review" : "Approved";
    case "queued":
      return "Build queued";
    case "failed":
    case "wiki":
    case "ticket1":
      return "Build failed";
    case "waiting":
      return "Waiting on ticket";
    case "email-platform":
    case "ticket-number":
    case "ticket-wrong":
      return "Emailing Platform";
    case "ticket2":
      return "Ticket, take two";
    case "retry":
      return "Build again";
    case "jira":
    case "jira-wait":
      return "Waiting on deploy";
    case "deployed":
      return "Deployed";
    case "next-cycle":
      return warRoom ? "War room" : "Write code";
  }
}

/** One email that has arrived, as plain data; `emailsFor` turns it into the message. */
type MailRec = { id: "failed" | "asked" | "number" | "replied" | "wrong" | "retry"; day?: number; text?: string };

/** What is saved between visits. Bump the version when the steps change, so old progress is dropped rather than misread. */
const PROGRESS_VERSION = 1;
type Progress = {
  v: number;
  stage: Stage;
  day: number;
  branch: string | null;
  code: string;
  commit: { hash: string; message: string } | null;
  log: LogLine[];
  mailRecs: MailRec[];
  openEmail: string;
  firstGroup: string;
  warRoom: boolean;
};

const STAGES: readonly Stage[] = [
  "branch",
  "edit",
  "commit",
  "push",
  "pr",
  "review",
  "queued",
  "failed",
  "wiki",
  "ticket1",
  "waiting",
  "email-platform",
  "ticket-number",
  "ticket-wrong",
  "ticket2",
  "retry",
  "jira",
  "jira-wait",
  "deployed",
  "next-cycle",
];
const MAIL_IDS = ["failed", "asked", "number", "replied", "wrong", "retry"];

/** The saved progress, or null if there is none or it isn't something this version wrote. */
function loadProgress(key: string): Progress | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<Progress>;
    const ok =
      p.v === PROGRESS_VERSION &&
      STAGES.includes(p.stage as Stage) &&
      p.stage !== "next-cycle" &&
      typeof p.day === "number" &&
      typeof p.code === "string" &&
      (p.branch === null || typeof p.branch === "string") &&
      (p.commit === null || (typeof p.commit?.hash === "string" && typeof p.commit.message === "string")) &&
      Array.isArray(p.log) &&
      p.log.every((l) => typeof l?.cmd === "string") &&
      Array.isArray(p.mailRecs) &&
      p.mailRecs.every((r) => MAIL_IDS.includes(r?.id)) &&
      typeof p.openEmail === "string" &&
      typeof p.firstGroup === "string" &&
      typeof p.warRoom === "boolean";
    return ok ? (p as Progress) : null;
  } catch {
    return null;
  }
}

const never = () => () => {};

export function EnterpriseDevView({ author }: { author: string }) {
  // Saved progress lives in the browser, so it can only be read once the page has hydrated; until then, draw nothing
  // rather than the first step, and the timeline doesn't play a night to catch up.
  const hydrated = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
  if (!hydrated) return <div className="cl" />;
  return <EnterpriseDevSession author={author} />;
}

function EnterpriseDevSession({ author }: { author: string }) {
  const storageKey = `enterprise-dev-progress:${author}`;
  const [initial] = useState(() => loadProgress(storageKey));
  const [stage, setStage] = useState<Stage>(initial?.stage ?? "branch");
  const [day, setDay] = useState<number>(initial?.day ?? DAYS.code);
  const [branch, setBranch] = useState<string | null>(initial?.branch ?? null);
  const [code, setCode] = useState(initial?.code ?? START_CODE);
  const [commit, setCommit] = useState<{ hash: string; message: string } | null>(initial?.commit ?? null);
  const [log, setLog] = useState<LogLine[]>(initial?.log ?? []);
  const [mailRecs, setMailRecs] = useState<MailRec[]>(initial?.mailRecs ?? []);
  const [openEmail, setOpenEmail] = useState(initial?.openEmail ?? "");
  const [firstGroup, setFirstGroup] = useState(initial?.firstGroup ?? "");
  const [warRoom, setWarRoom] = useState(initial?.warRoom ?? false);
  const topRef = useRef<HTMLDivElement>(null);

  const nextDay = useCallback(() => setDay((d) => d + 1), []);
  const say = (...lines: LogLine[]) => setLog((l) => [...l, ...lines]);
  const mail = (...recs: MailRec[]) => {
    setMailRecs((all) => [...all, ...recs]);
    setOpenEmail(recs.at(-1)!.id);
  };
  /** Moves on, and brings the new step's top into view: the steps are tall, and the last one's button is at its bottom. */
  const go = (next: Stage, nextDay?: number) => {
    setStage(next);
    if (nextDay !== undefined) setDay(nextDay);
    requestAnimationFrame(() => topRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
  };

  const restart = () => {
    setStage("branch");
    setDay(DAYS.code);
    setBranch(null);
    setCode(START_CODE);
    setCommit(null);
    setLog([]);
    setMailRecs([]);
    setOpenEmail("");
    setFirstGroup("");
    setWarRoom(false);
  };

  /** The inbox, rebuilt from what has arrived: the records are plain data, so they can be saved with the rest of the progress. */
  const emailsFor = (r: MailRec): Email[] => {
    switch (r.id) {
      case "failed":
        return [
          ...officeEmails(r.day ?? day),
          {
            id: "failed",
            fromName: BOT.name,
            from: BOT.email,
            to: "you",
            subject: "[FAILED] storefront-web build #88412",
            when: `${shortDateOf(r.day ?? day)}, 4:47 PM`,
            body: <FailureEmail onGuide={() => go("wiki")} />,
          },
        ];
      case "asked":
        return [
          {
            id: "asked",
            fromName: "You",
            from: "you@globalcorp.com",
            to: PLATFORM.email,
            subject: "storefront-web build failing since Wednesday",
            when: `${shortDateOf(r.day ?? day)}, 10:02 AM`,
            sent: true,
            body: <p className="whitespace-pre-wrap">{r.text}</p>,
          },
        ];
      case "number":
        return [
          {
            id: "number",
            fromName: PLATFORM.name,
            from: PLATFORM.email,
            to: "you",
            subject: "RE: storefront-web build failing since Wednesday",
            when: `${shortDateOf(DAYS.askedForNumber)}, 3:58 PM`,
            body: <PlatformReply>What’s the ticket number?</PlatformReply>,
          },
        ];
      case "replied":
        return [
          {
            id: "replied",
            fromName: "You",
            from: "you@globalcorp.com",
            to: PLATFORM.email,
            subject: "RE: storefront-web build failing since Wednesday",
            when: `${shortDateOf(r.day ?? day)}, 4:01 PM`,
            sent: true,
            body: <p className="whitespace-pre-wrap">{r.text}</p>,
          },
        ];
      case "wrong":
        return [
          {
            id: "wrong",
            fromName: PLATFORM.name,
            from: PLATFORM.email,
            to: "you",
            subject: `RE: storefront-web build failing since Wednesday`,
            when: `${shortDateOf(DAYS.ticketWrong)}, 11:20 AM`,
            body: <WrongTicketReply group={firstGroup} />,
          },
        ];
      case "retry":
        return [
          {
            id: "retry",
            fromName: PLATFORM.name,
            from: PLATFORM.email,
            to: "you",
            subject: `${SECOND_TICKET}: storefront-web build`,
            when: `${shortDateOf(DAYS.retryBuild)}, 2:15 PM`,
            body: <PlatformReply>Try your build again.</PlatformReply>,
          },
        ];
    }
  };
  const emails = mailRecs.flatMap(emailsFor);

  // Progress survives a reload: every change is saved, per person, and nothing is kept once the run is over
  // (the last step offers a fresh start).
  useEffect(() => {
    try {
      if (stage === "next-cycle") localStorage.removeItem(storageKey);
      else {
        const progress: Progress = { v: PROGRESS_VERSION, stage, day, branch, code, commit, log, mailRecs, openEmail, firstGroup, warRoom };
        localStorage.setItem(storageKey, JSON.stringify(progress));
      }
    } catch {
      // Storage full or blocked: the experience still works, it just won't survive a reload.
    }
  }, [storageKey, stage, day, branch, code, commit, log, mailRecs, openEmail, firstGroup, warRoom]);

  const sprint = stage === "next-cycle" ? sprintOf(NEXT_CYCLE_DAY) : 1;
  const mailbox = (children?: ReactNode) => (
    <MailWindow emails={emails} openId={openEmail} onOpen={setOpenEmail}>
      {children}
    </MailWindow>
  );

  return (
    <div className="cl space-y-5">
      <div className="sticky -top-6 z-20 ml-[calc(50%-50cqw)] w-[100cqw]">
        <SprintTimeline day={day} sprint={sprint} label={markerLabel(stage, day, warRoom)} />
      </div>
      <div ref={topRef} className="scroll-mt-40" />

      {stage === "branch" && (
        <>
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <Timer className="size-4" />
            10–12 minutes
          </p>
          <TicketCard />
          <BranchStep
            onCreate={(name) => {
              setBranch(name);
              say({ cmd: `git switch -c ${name}`, out: `Switched to a new branch '${name}'` });
              go("edit");
            }}
          />
        </>
      )}

      {stage === "edit" && branch && (
        <EditStep code={code} branch={branch} onChange={setCode} onReset={() => setCode(START_CODE)} onDone={() => go("commit")} />
      )}

      {stage === "commit" && branch && (
        <CommitStep
          code={code}
          onBack={() => go("edit")}
          onCommit={(message) => {
            const hash = fakeHash(`${message}:${code}`);
            setCommit({ hash, message });
            say(
              { cmd: `git add ${FILE}` },
              {
                cmd: `git commit -m "${message.replaceAll('"', '\\"')}"`,
                out: `[${branch} ${hash}] ${message}\n 1 file changed, 1 insertion(+), 1 deletion(-)`,
              },
            );
            go("push");
          }}
        />
      )}

      {stage === "push" && branch && commit && (
        <PushStep
          branch={branch}
          commit={commit}
          onPushed={() => {
            say({
              cmd: `git push -u origin ${branch}`,
              out: `To git.globalcorp.com/${REPO}.git\n * [new branch]      ${branch} -> ${branch}`,
            });
            go("pr");
          }}
        />
      )}

      {stage === "pr" && branch && commit && (
        <PrStep
          branch={branch}
          defaultTitle={commit.message}
          onOpen={() => {
            say({ cmd: `# Opened pull request #${PR_NUMBER}: ${branch} → main` });
            go("review");
          }}
        />
      )}

      {stage === "review" && branch && commit && (
        <ReviewStep
          day={day}
          author={author}
          branch={branch}
          commit={commit}
          code={code}
          onDayPasses={nextDay}
          onMerge={() => {
            say({ cmd: `# Merged pull request #${PR_NUMBER} into main` }, { cmd: "# Platform build #88412 queued (position 41)" });
            go("queued");
          }}
        />
      )}

      {stage === "queued" && (
        <QueuedStep
          onMail={() => {
            say({ cmd: `# Build #88412 FAILED: ${ERROR_CODE}` });
            mail({ id: "failed", day });
            go("failed");
          }}
        />
      )}

      {stage === "failed" && (
        <StepCard
          title="Your build failed"
          why="At Globalcorp, the Platform Team owns the build pipeline and you can’t see inside it. All you get is this automatic email. Read the error, then click the link to the troubleshooting guide."
        >
          <div className="px-5 py-4">{mailbox()}</div>
        </StepCard>
      )}

      {stage === "wiki" && (
        <StepCard
          title="Find your error in the guide"
          why={
            <>
              The guide lists the build errors the Platform Team knows about. Look for the code in your email,{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 text-xs text-foreground">{ERROR_CODE}</code>, and click an entry to see its
              fix.
            </>
          }
        >
          <div className="px-5 py-4">
            <BuildErrorWiki
              nudgeAfter={2}
              onGiveUp={() => go("ticket1")}
              nudge={
                <Narrator>
                  Close, but none of them is quite your error, are they? There are dozens more where those came from, and none will match.
                  Click “My issue isn’t shown” and ask a human.
                </Narrator>
              }
            />
          </div>
        </StepCard>
      )}

      {stage === "ticket1" && (
        <StepCard
          title="Open a ticket"
          why="Help with the build goes through ServiceNow. “What to enter” says what goes in each field. Type it in, then submit."
        >
          <div className="px-5 py-4">
            <TicketForm
              look="servicenow"
              heading="Create Incident"
              number={FIRST_TICKET}
              fields={firstTicketFields(author)}
              shrug="Uh, nobody here knows. Take your best shot."
              submitLabel="Submit"
              onSubmit={(v) => {
                setFirstGroup(v.group ?? "");
                go("waiting");
              }}
            />
          </div>
        </StepCard>
      )}

      {stage === "waiting" && (
        <WaitingStep day={day} group={firstGroup} onDayPasses={nextDay} onEmail={() => go("email-platform", DAYS.emailPlatform)} />
      )}

      {stage === "email-platform" && (
        <StepCard
          title="Email the Platform Team"
          why="Someone on your team says the Platform Team has an email address, and that it sometimes works better than a ticket. The email is written for you. Click Send."
        >
          <div className="px-5 py-4">
            <div className="rounded-xl border bg-background px-5 py-4">
              <Compose
                to={PLATFORM.email}
                subject="storefront-web build failing since Wednesday"
                initial={`Hi Platform Team,\n\nMy storefront-web build has been failing since Wednesday and my ticket hasn’t been picked up yet. Could someone take a look?\n\nThanks,\n${author}`}
                onSend={(text) => {
                  mail({ id: "asked", day, text }, { id: "number" });
                  go("ticket-number", DAYS.askedForNumber);
                }}
              />
            </div>
          </div>
        </StepCard>
      )}

      {stage === "ticket-number" && (
        <StepCard
          title="Reply with the ticket number"
          why={
            <>
              A whole day later, the Platform Team wrote back. Reply with your ticket number and send it. It’s on your ServiceNow ticket:{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 text-xs text-foreground">{FIRST_TICKET}</code>.
            </>
          }
        >
          <div className="px-5 py-4">
            {mailbox(
              <Compose
                to={PLATFORM.email}
                subject="RE: storefront-web build failing since Wednesday"
                placeholder="Type the ticket number"
                ok={(t) => t.toUpperCase().includes(FIRST_TICKET)}
                onSend={(text) => {
                  mail({ id: "replied", day, text }, { id: "wrong" });
                  go("ticket-wrong", DAYS.ticketWrong);
                }}
              />,
            )}
          </div>
        </StepCard>
      )}

      {stage === "ticket-wrong" && (
        <StepCard title="Your ticket was put in wrong" why="Another day, another email. Read it, then open the new ticket.">
          <div className="space-y-4 px-5 py-4">
            {mailbox()}
            <div className="flex justify-end">
              <Button variant="brand" onClick={() => go("ticket2")}>
                <Ticket />
                Open a new ticket
              </Button>
            </div>
          </div>
        </StepCard>
      )}

      {stage === "ticket2" && (
        <StepCard
          title="Open the ticket again, properly"
          why={
            <>
              This time it goes to <code className="rounded bg-muted px-1.5 py-0.5 text-xs text-foreground">{RIGHT_GROUP}</code>, and the
              description has the error code and your build stack (the storefront builds with {BUILD_STACK}). “What to enter” has it all.
            </>
          }
        >
          <div className="px-5 py-4">
            <TicketForm
              look="servicenow"
              heading="Create Incident"
              number={SECOND_TICKET}
              fields={secondTicketFields(author)}
              submitLabel="Submit"
              onSubmit={() => {
                mail({ id: "retry" });
                go("retry", DAYS.retryBuild);
              }}
            />
          </div>
        </StepCard>
      )}

      {stage === "retry" && (
        <RetryStep
          mailbox={mailbox()}
          onPassed={() => {
            say({ cmd: "# Build #88419 passed: storefront-web:1.48.0+b88419" });
            go("jira");
          }}
        />
      )}

      {stage === "jira" && (
        <StepCard
          title="Request a deployment"
          why="The build passed, but developers at Globalcorp can’t deploy their own code. The Release team takes requests in Jira, not ServiceNow, so most of what you just typed goes in again, along with some questions about the build. “What to enter” has the answers."
        >
          <div className="px-5 py-4">
            <TicketForm
              look="jira"
              heading="Create issue"
              number={`${JIRA_KEY} (draft)`}
              fields={jiraFields(author)}
              submitLabel="Create"
              onSubmit={() => go("jira-wait")}
            />
          </div>
        </StepCard>
      )}

      {stage === "jira-wait" && (
        <JiraWaitStep
          day={day}
          onDayPasses={nextDay}
          onDeployed={() => {
            say({ cmd: `# ${JIRA_KEY}: deployed storefront-web:1.48.0+b88419 to PROD-US` });
            go("deployed", DAYS.deployed);
          }}
        />
      )}

      {stage === "deployed" && (
        <DeployedStep
          code={code}
          onNext={() => {
            recordRun({ experience: "enterprise-developer" });
            go("next-cycle", NEXT_CYCLE_DAY);
          }}
        />
      )}

      {stage === "next-cycle" && <NextCycleStep warRoom={warRoom} onJoin={() => setWarRoom(true)} onRestart={restart} />}

      <Terminal log={log} />
    </div>
  );
}

// ---------------------------------------------------------------- narration

/** The orange aside the Developer experience uses for a change of persona, here for the narrator butting in. */
function Narrator({ children }: { children: ReactNode }) {
  return (
    <div className="flex gap-3 rounded-xl border border-orange-500/40 bg-orange-500/10 px-5 py-4 text-sm">
      <UserRoundCog className="mt-0.5 size-4 shrink-0 text-orange-600 dark:text-orange-400" />
      <div className="max-w-3xl space-y-1">
        <p>{children}</p>
      </div>
    </div>
  );
}

function TicketCard() {
  return (
    <section className="divide-y overflow-hidden rounded-2xl border bg-card shadow-sm">
      <div className="flex gap-3 bg-brand-subtle/50 px-5 py-4 text-sm">
        <span className="text-base leading-5" aria-hidden>
          👋
        </span>
        {/* prettier-ignore */}
        <p className="max-w-3xl">
          <span className="font-medium">Welcome to Globalcorp!</span> You have been hired at a large company after your success at Greenleaf
          Shop. But things move quickly here- everything has to be deployed to production within a 2 week cycle (or sprint).
          <br /><br />
          Luckily your first code change is an easy one!
        </p>
      </div>
      <div className="bg-muted/40 px-5 py-5">
        <div className="mx-auto max-w-3xl overflow-hidden rounded-md border border-slate-300 bg-white text-slate-800 shadow-md">
          <div className="flex items-center gap-3 bg-slate-800 px-4 py-2 text-xs text-slate-200">
            <Ticket className="size-4 text-emerald-400" />
            <span className="font-semibold">Service Desk</span>
            <span className="text-slate-400">Tasks › Change requests</span>
            <span className="ml-auto flex items-center gap-2">
              <span className="size-5 rounded-full bg-slate-600" aria-hidden />
              <span className="text-slate-300">You</span>
            </span>
          </div>
          <div className="flex items-center gap-3 border-b border-slate-200 bg-slate-100 px-4 py-2">
            <span className="font-mono text-sm font-semibold">{TICKET.id}</span>
            <span className="rounded bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-800">New</span>
            <span className="ml-auto flex gap-1.5 text-xs" aria-hidden>
              <span className="rounded border border-slate-300 bg-white px-2.5 py-1">Update</span>
              <span className="rounded border border-slate-300 bg-white px-2.5 py-1">Resolve</span>
            </span>
          </div>
          <dl className="grid gap-x-6 gap-y-3 px-4 py-4 text-sm sm:grid-cols-2">
            <TicketField label="Requested by" value={TICKET.from} />
            <TicketField label="Priority" value="3 - Moderate" />
            <TicketField label="Assigned to" value="You" />
            <TicketField label="Category" value="Website content" />
            <div className="sm:col-span-2">
              <TicketField label="Short description" value={TICKET.title} />
            </div>
            <div className="sm:col-span-2">
              <TicketField label="Description" value={TICKET.body} tall />
            </div>
          </dl>
        </div>
      </div>
    </section>
  );
}

function TicketField({ label, value, tall }: { label: string; value: string; tall?: boolean }) {
  return (
    <div>
      <dt className="mb-1 text-xs font-medium text-slate-500">{label}</dt>
      <dd className={`rounded border border-slate-300 bg-slate-50 px-2.5 py-1.5 ${tall ? "min-h-16 leading-6" : ""}`}>{value}</dd>
    </div>
  );
}

// ---------------------------------------------------------------- day one: the code

function BranchStep({ onCreate }: { onCreate: (name: string) => void }) {
  const [value, setValue] = useState(SUGGESTED_BRANCH);
  const name = cleanBranchName(value);
  const missing = new Set<string>();
  if (!name) missing.add("branch-name");
  const check = useRequiredCheck(missing);
  return (
    <StepCard
      title="Create a branch"
      why={
        <>
          This will look familiar from the Greenleaf Shop job. The first step is creating a branch (a copy) of the code you can safely
          update.
          <br />
          <br />
          There is a default name here for your branch. It demonstrates a good practice of tying the name back to the reason for making this
          change (the ticket number in this case).
        </>
      }
    >
      <form className="flex flex-wrap items-end gap-3 px-5 py-4" onSubmit={check.submit(() => onCreate(name))}>
        <FloatingField
          id="branch-name"
          label="Branch name"
          required
          {...check.flag("branch-name")}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          wrapperClassName={cn("min-w-64 grow sm:max-w-md", check.shake("branch-name"))}
          className="font-mono"
          spellCheck={false}
        />
        <Button type="submit" variant="brand">
          <GitBranch />
          Create branch
        </Button>
      </form>
    </StepCard>
  );
}

function EditStep({
  code,
  branch,
  onChange,
  onReset,
  onDone,
}: {
  code: string;
  branch: string;
  onChange: (code: string) => void;
  onReset: () => void;
  onDone: () => void;
}) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const task = TASKS[0]!;
  const done = task.done(code);
  const changed = code !== START_CODE;
  return (
    <StepCard
      title="Make Michael’s change"
      why={
        <>
          One change this time: {task.label.charAt(0).toLowerCase() + task.label.slice(1)}. {task.hint}
        </>
      }
      info={
        <button
          type="button"
          onClick={() => {
            const range = task.locate(code);
            const input = inputRef.current;
            if (!range || !input) return;
            input.focus({ preventScroll: true });
            input.setSelectionRange(...range);
          }}
          className="flex cursor-pointer items-center gap-2 rounded-lg border bg-card px-3 py-2 text-left text-sm transition-colors hover:border-brand-border"
        >
          <span
            className={cn(
              "grid size-4 shrink-0 place-items-center rounded-full border",
              done
                ? "border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-500"
                : "border-muted-foreground/40",
            )}
          >
            {done && <Check className="size-3" strokeWidth={3} />}
          </span>
          {task.label}
          <span className="text-xs text-muted-foreground">(click to put your cursor there)</span>
        </button>
      }
    >
      <div className="grid lg:grid-cols-2 lg:divide-x max-lg:divide-y">
        <div className="min-w-0">
          <div className="flex items-center gap-2 border-b px-4 py-2 text-xs">
            <span className="font-mono font-medium">{FILE}</span>
            <span className="ml-auto inline-flex items-center gap-1 font-mono text-muted-foreground">
              <GitBranch className="size-3" />
              {branch}
            </span>
          </div>
          <CodeEditor value={code} onChange={onChange} label={`Code editor for ${FILE}`} inputRef={inputRef} className="h-96" />
        </div>
        <BrowserFrame code={code} address="preview.globalcorp-outfitters.com" className="h-[26.5rem]" />
      </div>
      <div className="flex flex-wrap items-center gap-2 px-5 py-4">
        {changed && (
          <Button variant="ghost" onClick={onReset}>
            <RotateCcw />
            Undo all changes
          </Button>
        )}
        <Button variant="brand" className="ml-auto" disabled={!done} onClick={onDone}>
          Continue
          <ArrowRight />
        </Button>
      </div>
    </StepCard>
  );
}

function CommitStep({ code, onBack, onCommit }: { code: string; onBack: () => void; onCommit: (message: string) => void }) {
  const [message, setMessage] = useState(`${TICKET.id}: ${TICKET.title}`);
  const trimmed = message.trim();
  const missing = new Set<string>();
  if (!trimmed) missing.add("commit-message");
  const check = useRequiredCheck(missing);
  return (
    <StepCard
      title="Commit your change"
      why="A commit saves your copy of the change.  The default commit shown here shows a good example that continues tying the work back to the reason for doing it- but feel free to change if you are feeling saaaaaaucy!"
    >
      <div className="px-5 py-4">
        <DiffView before={START_CODE} after={code} file={FILE} />
      </div>
      <form className="flex flex-wrap items-end gap-3 px-5 py-4" onSubmit={check.submit(() => onCommit(trimmed))}>
        <FloatingField
          id="commit-message"
          label="Commit message"
          required
          {...check.flag("commit-message")}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          wrapperClassName={cn("min-w-64 grow", check.shake("commit-message"))}
          autoFocus
        />
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={onBack}>
            Back to editing
          </Button>
          <Button type="submit" variant="brand">
            <GitCommitHorizontal />
            Commit
          </Button>
        </div>
      </form>
    </StepCard>
  );
}

function PushStep({ branch, commit, onPushed }: { branch: string; commit: { hash: string; message: string }; onPushed: () => void }) {
  const [pushing, setPushing] = useState(false);
  return (
    <StepCard
      title="Push your branch"
      why="This copies the update on your computer to a branch in the company repository.  Branches are just copies of code with potential changes.  They are not part of the build and deploy path heading to production yet. "
    >
      <div className="flex items-center gap-3 px-5 py-2.5 text-sm">
        <GitCommitHorizontal className="size-4 shrink-0 text-brand" />
        <span className="min-w-0 grow truncate">{commit.message}</span>
        <code className="shrink-0 text-xs text-muted-foreground">{commit.hash}</code>
      </div>
      <div className="flex justify-end px-5 py-4">
        <Button
          variant="brand"
          disabled={pushing}
          onClick={() => {
            setPushing(true);
            setTimeout(onPushed, 900);
          }}
        >
          {pushing ? <Loader2 className="animate-spin" /> : <CloudUpload />}
          {pushing ? "Pushing…" : `Push ${branch}`}
        </Button>
      </div>
    </StepCard>
  );
}

function PrStep({ branch, defaultTitle, onOpen }: { branch: string; defaultTitle: string; onOpen: () => void }) {
  const [title, setTitle] = useState(defaultTitle);
  const [body, setBody] = useState(`Closes ${TICKET.id}.`);
  const missing = new Set<string>();
  if (!title.trim()) missing.add("pr-title");
  const check = useRequiredCheck(missing);
  return (
    <StepCard
      title="Open a pull request"
      why={`Ask for ${branch} to be pulled into the main branch. If approved, your code will be merged with the existing code (and all updates made by other devs this sprint) into the main branch.  The main branch is typically the one going to production so testing happens here (by people, scripts, or AI).   so developers aren't off the hook until their code shows up for customers.`}
    >
      <form className="grid gap-4 px-5 py-4" onSubmit={check.submit(onOpen)}>
        <FloatingField
          id="pr-title"
          label="Title"
          required
          {...check.flag("pr-title")}
          wrapperClassName={check.shake("pr-title")}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <FloatingTextarea id="pr-description" label="Description" value={body} onChange={(e) => setBody(e.target.value)} rows={3} />
        <div className="flex justify-end">
          <Button type="submit" variant="brand">
            <GitPullRequest />
            Open pull request
          </Button>
        </div>
      </form>
    </StepCard>
  );
}

/** How long each day of waiting for the reviewers takes on screen, in milliseconds. */
const REVIEW_DAY_MS = 5000;

function ReviewStep({
  day,
  author,
  branch,
  commit,
  code,
  onDayPasses,
  onMerge,
}: {
  day: number;
  author: string;
  branch: string;
  commit: { hash: string; message: string };
  code: string;
  onDayPasses: () => void;
  onMerge: () => void;
}) {
  const approved = day >= DAYS.approved;
  useEffect(() => {
    if (approved) return;
    const t = setTimeout(onDayPasses, REVIEW_DAY_MS);
    return () => clearTimeout(t);
  }, [approved, day, onDayPasses]);

  const reviews = [
    { who: "Marcus Lee", note: "In PI planning all day. Will look tomorrow.", on: DAYS.code + 1 },
    { who: "Sofia Brandt", note: "Approved. Looks fine to me.", on: DAYS.approved },
    { who: "Marcus Lee", note: "Approved.", on: DAYS.approved },
  ].filter((r) => r.on <= day);

  return (
    <StepCard
      title={approved ? "Approved, two days later" : "Hang tight!  Your change is waiting for approvals."}
      why={
        approved
          ? "PHEW!  That took a while.  Company policy says two people must approve any production storefront change- but that team were in back to back planning meetings."
          : "Your pull request needs two approvals from the storefront-approvers group. Watch the timeline at the top."
      }
    >
      <div className="space-y-3 px-5 py-4">
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-brand px-2.5 py-0.5 text-xs font-medium text-brand-foreground">
            <GitPullRequest className="size-3.5" />
            Open
          </span>
          <span>
            <span className="font-medium text-foreground">{author}</span> wants to merge 1 commit into <code className="text-xs">main</code>{" "}
            from <code className="text-xs">{branch}</code> · #{PR_NUMBER}
          </span>
        </div>
        <DiffView before={START_CODE} after={code} file={FILE} />
        <div className="divide-y rounded-xl border bg-card text-sm">
          <div className="flex items-center gap-3 px-5 py-2.5">
            <CircleDashed className="size-4 shrink-0 text-muted-foreground" />
            <span className="grow">No checks configured for this repository</span>
            <code className="text-xs text-muted-foreground">{commit.hash}</code>
          </div>
          {reviews.map((r, k) => (
            <div key={k} className="flex items-center gap-3 px-5 py-2.5">
              {r.note.startsWith("Approved") ? (
                <Check className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Clock className="size-4 shrink-0 text-muted-foreground" />
              )}
              <span className="font-medium">{r.who}</span>
              <span className="grow text-muted-foreground">{r.note}</span>
              <span className="text-xs text-muted-foreground">{shortDateOf(r.on)}</span>
            </div>
          ))}
          {!approved && (
            <div className="flex items-center gap-3 px-5 py-2.5 text-muted-foreground">
              <Loader2 className="size-4 shrink-0 animate-spin text-brand" />
              {longDateOf(day)}. Still waiting for reviews.
            </div>
          )}
        </div>
      </div>
      <div className="flex justify-end px-5 py-4">
        <Button variant="brand" disabled={!approved} onClick={onMerge}>
          <GitMerge />
          Merge pull request
        </Button>
      </div>
    </StepCard>
  );
}

// ---------------------------------------------------------------- the build fails

const QUEUE = [
  "Merged. Platform build #88412 queued, position 41.",
  "1 hour later...",
  "2 hours later...",
  "3 hours later...",
  "4 hours later.... you get an email...?",
];

function QueuedStep({ onMail }: { onMail: () => void }) {
  const [shown, setShown] = useState(1);
  useEffect(() => {
    if (shown >= QUEUE.length) return;
    const t = setTimeout(() => setShown((s) => s + 1), 1100);
    return () => clearTimeout(t);
  }, [shown]);
  const arrived = shown >= QUEUE.length;
  return (
    <StepCard
      title="Waiting for the application build pipeline"
      why="The documentation from this team says a pipeline typically takes around 30 minutes to complete. You don’t have any visibility to what is happening - so just hang tight!"
    >
      <ol className="divide-y text-sm">
        {QUEUE.slice(0, shown).map((line, k) => (
          <li key={k} className="flex items-center gap-3 px-5 py-2.5 animate-in fade-in">
            {k === QUEUE.length - 1 ? (
              <Mail className="size-4 shrink-0 text-brand" />
            ) : (
              <Hourglass className="size-4 shrink-0 text-muted-foreground" />
            )}
            {line}
          </li>
        ))}
      </ol>
      <div className="flex justify-end px-5 py-4">
        <Button variant="brand" disabled={!arrived} onClick={onMail}>
          <Mail />
          Open the email
        </Button>
      </div>
    </StepCard>
  );
}

/** The rest of the inbox, for fun: the mail a big company sends everyone, which arrived before the build's. */
function officeEmails(day: number): Email[] {
  const today = shortDateOf(day);
  return [
    {
      id: "welcome",
      fromName: "Globalcorp People Team",
      from: "people@globalcorp.example",
      to: "you",
      subject: "Welcome to Globalcorp!",
      when: `${shortDateOf(DAYS.code)}, 8:30 AM`,
      body: (
        <>
          <p>Welcome aboard! We’re thrilled to have you join the Globalcorp family.</p>
          <p>
            Your laptop is on its way, your badge will be ready in 3 to 5 business days, and your first 14 mandatory trainings are already
            waiting in the Learning Portal. Please complete them by Friday.
          </p>
          <p className="text-xs text-muted-foreground">Synergy starts with you. 💙</p>
        </>
      ),
    },
    {
      id: "prince",
      fromName: "Prince Bartholomew of Eastern Glimmerstan",
      from: "prince.bartholomew.urgent@royal-glimmerstan-mail.example",
      to: "you",
      subject: "URGENT AND CONFIDENTIAL: your humble assistance requested",
      when: `${shortDateOf(DAYS.code + 1)}, 3:12 AM`,
      body: (
        <>
          <p>Dearest Friend,</p>
          <p>
            I am Crown Prince Bartholomew of Eastern Glimmerstan. Due to a most unfortunate royal misunderstanding, I must urgently move my
            family’s fortune of $47,000,000 to America, and I cannot do it alone.
          </p>
          <p>
            All I need is a trustworthy person such as yourself to help me enter the country and to cover a small processing fee of $2,500.
            In return, you will receive 30% of the fortune. Please reply with your full name, bank details and a photo of your passport.
          </p>
          <p>Yours in royal confidence, Prince Bartholomew</p>
        </>
      ),
    },
    {
      id: "fridge",
      fromName: "Facilities",
      from: "facilities@globalcorp.example",
      to: "all-staff",
      subject: "Reminder: the 4th floor fridge will be cleaned out Friday",
      when: `${shortDateOf(DAYS.approved)}, 11:05 AM`,
      body: (
        <>
          <p>Hello everyone,</p>
          <p>
            Anything left in the 4th floor fridge after 5 PM on Friday will be thrown away. This includes the yogurt that has been there
            since March. Labels do not make food immortal.
          </p>
          <p>Thank you for your cooperation.</p>
        </>
      ),
    },
    {
      id: "survey",
      fromName: "Employee Experience",
      from: "engagement@globalcorp.example",
      to: "all-staff",
      subject: "Reminder: please complete the 87-question pulse survey (3 minutes)",
      when: `${shortDateOf(DAYS.emailPlatform)}, 9:15 AM`,
      body: (
        <>
          <p>Your voice matters! Only 12% of your department has completed this quarter’s Pulse Survey.</p>
          <p>It takes about 3 minutes. Participation is optional but strongly encouraged, and your answers are completely anonymous.</p>
        </>
      ),
    },
    {
      id: "meeting",
      fromName: "Dana from Project Management",
      from: "dana.pm@globalcorp.example",
      to: "you",
      subject: "Invitation: Sync on the sync about alignment (30 min)",
      when: `${today}, 1:40 PM`,
      body: (
        <>
          <p>Hi all,</p>
          <p>
            Let’s circle back on the alignment sync so we can align on next steps ahead of the follow-up. I’ve put 30 minutes on everyone’s
            calendar. Please accept so I can see who’s coming.
          </p>
          <p>Thanks!</p>
        </>
      ),
    },
    {
      id: "password",
      fromName: "IT Help Desk",
      from: "helpdesk@globalcorp.example",
      to: "you",
      subject: "Your password expires in 3 days",
      when: `${today}, 2:58 PM`,
      body: (
        <>
          <p>
            Your Globalcorp password will expire in 3 days. Passwords must be changed every 60 days and must not resemble any of your
            previous 24 passwords.
          </p>
          <p className="text-xs text-muted-foreground">This is an automated message. Replies to this address are not monitored.</p>
        </>
      ),
    },
  ];
}

function FailureEmail({ onGuide }: { onGuide: () => void }) {
  return (
    <>
      <p className="text-xs text-muted-foreground">This is an automated message. Replies to this address are not monitored.</p>
      <p>
        Build <span className="font-mono">#88412</span> of <span className="font-mono">storefront-web</span> failed at stage{" "}
        <span className="font-mono">sbom-sign</span>.
      </p>
      <pre className="overflow-x-auto rounded-lg bg-zinc-950 px-4 py-3 font-mono text-[11px] leading-relaxed text-zinc-200">
        {BUILD_LOG}
      </pre>
      <p>
        To resolve, see the troubleshooting guide:{" "}
        <button type="button" onClick={onGuide} className="cursor-pointer font-medium text-brand underline underline-offset-2">
          go/build-errors
        </button>
      </p>
      <p className="text-xs text-muted-foreground">Sincerely, Platform Engineering Team</p>
    </>
  );
}

function PlatformReply({ children }: { children: ReactNode }) {
  return (
    <>
      <p>{children}</p>
      <p className="text-xs text-muted-foreground">
        {PLATFORM.name}
        <br />
        Platform Engineering, Build Operations
        <br />
        Sent from my phone
      </p>
    </>
  );
}

function WrongTicketReply({ group }: { group: string }) {
  return (
    <PlatformReply>
      {group === RIGHT_GROUP ? (
        <>
          Hi. {FIRST_TICKET} landed in the right queue, which is honestly impressive, but it has no error code and no build stack, so we
          can’t action it.{" "}
        </>
      ) : (
        <>
          Hi. {FIRST_TICKET} was put in wrong. It went to {group || "no group at all"}, and it has no error code or build stack, so we can’t
          action it.{" "}
        </>
      )}
      Please enter a new ticket assigned to <span className="font-mono">{RIGHT_GROUP}</span>, and make sure the description has the error
      code and the software build stack you’re using. I’ve closed {FIRST_TICKET}.
    </PlatformReply>
  );
}

function WaitingStep({ day, group, onDayPasses, onEmail }: { day: number; group: string; onDayPasses: () => void; onEmail: () => void }) {
  const waited = day - DAYS.firstTicket;
  const updates = [
    `${shortDateOf(DAYS.firstTicket)}: Incident created. Routed to ${group}.`,
    ...Array.from(
      { length: waited },
      (_, k) => `${shortDateOf(DAYS.firstTicket + k + 1)}: No update. SLA timer paused (“awaiting assignment”).`,
    ),
  ];
  return (
    <StepCard
      title="Wait for someone to pick it up"
      why={
        waited < 2
          ? "Your ticket is in. Now it has to be assigned to someone in the group. Click “Wait another day” and watch the timeline."
          : "Two days and nobody has picked it up. You could keep waiting, or email the Platform Team directly."
      }
    >
      <div className="px-5 py-4">
        <IncidentRecord
          number={FIRST_TICKET}
          short="My build failed"
          group={group}
          state="New"
          assignee={null}
          opened={`${longDateOf(DAYS.firstTicket)}, 5:31 PM`}
          updates={updates}
        />
      </div>
      <div className="flex flex-wrap justify-end gap-2 px-5 py-4">
        <Button variant={waited < 2 ? "brand" : "outline"} onClick={onDayPasses} disabled={waited >= 2}>
          <Hourglass />
          Wait another day
        </Button>
        {waited >= 2 && (
          <Button variant="brand" onClick={onEmail}>
            <Mail />
            Email the Platform Team
          </Button>
        )}
      </div>
    </StepCard>
  );
}

const BUILD_STAGES = ["checkout", "npm ci", "unit tests", "sbom-sign", "publish"];

function RetryStep({ mailbox, onPassed }: { mailbox: ReactNode; onPassed: () => void }) {
  const [done, setDone] = useState<number | null>(null);
  useEffect(() => {
    if (done === null || done >= BUILD_STAGES.length) return;
    const t = setTimeout(() => setDone((d) => (d ?? 0) + 1), 800);
    return () => clearTimeout(t);
  }, [done]);
  const passed = done !== null && done >= BUILD_STAGES.length;
  return (
    <StepCard title="Try your build again" why="Nobody says what was wrong or what they changed. Run the build and see.">
      <div className="space-y-4 px-5 py-4">
        {mailbox}
        <div className="divide-y rounded-xl border bg-card text-sm">
          <div className="px-5 py-2.5 font-medium">
            {passed ? "Build #88419 passed" : done === null ? "Build storefront-web" : "Build #88419 running"}
          </div>
          {done !== null &&
            BUILD_STAGES.map((s, k) => (
              <div key={s} className="flex items-center gap-3 px-5 py-2">
                {k < done ? (
                  <Check className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : k === done ? (
                  <Loader2 className="size-4 shrink-0 animate-spin text-brand" />
                ) : (
                  <CircleDashed className="size-4 shrink-0 text-muted-foreground" />
                )}
                <span className="font-mono text-xs">{s}</span>
              </div>
            ))}
        </div>
      </div>
      <div className="flex justify-end px-5 py-4">
        {passed ? (
          <Button variant="brand" onClick={onPassed}>
            <Rocket />
            Request a deployment
          </Button>
        ) : (
          <Button variant="brand" disabled={done !== null} onClick={() => setDone(0)}>
            {done === null ? <RotateCcw /> : <Loader2 className="animate-spin" />}
            {done === null ? "Run the build" : "Building…"}
          </Button>
        )}
      </div>
    </StepCard>
  );
}

// ---------------------------------------------------------------- the deployment

function JiraWaitStep({ day, onDayPasses, onDeployed }: { day: number; onDayPasses: () => void; onDeployed: () => void }) {
  /** How many of the waits have happened: one a day from the day after the request went in. */
  const at = day - DAYS.jiraFiled;
  const last = at >= JIRA_WAITS.length;
  const status = at === 0 ? "Open" : JIRA_WAITS[at - 1]!.status;
  return (
    <StepCard
      title="Wait for the deployment"
      why={
        last
          ? "It’s finally scheduled. Click to watch it go out tonight."
          : "Your request is in the Release team’s queue. Click “Wait another day” to move the calendar along."
      }
    >
      <div className="px-5 py-4">
        <div className="overflow-hidden rounded-xl border border-sky-600/30 bg-background text-sm">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-sky-700 px-5 py-2.5 text-white">
            <span className="font-semibold">Jira</span>
            <span className="opacity-70">DPLY · Deployment Requests</span>
            <span className="ml-auto font-mono text-xs opacity-80">{JIRA_KEY}</span>
          </div>
          <div className="flex flex-wrap items-center gap-3 border-b px-5 py-2.5">
            <span className="font-medium">Deploy storefront-web for {TICKET.id}</span>
            <span className="ml-auto rounded bg-sky-600/15 px-2 py-0.5 text-xs font-semibold tracking-wide text-sky-800 uppercase dark:text-sky-300">
              {status}
            </span>
          </div>
          <ul className="divide-y">
            <li className="flex gap-3 px-5 py-2 text-xs">
              <span className="w-14 shrink-0 text-muted-foreground">{shortDateOf(DAYS.jiraFiled)}</span>
              Request created.
            </li>
            {JIRA_WAITS.slice(0, at).map((w, k) => (
              <li key={w.status} className="flex gap-3 px-5 py-2 text-xs">
                <span className="w-14 shrink-0 text-muted-foreground">{shortDateOf(DAYS.jiraFiled + k + 1)}</span>
                <span>
                  <span className="font-medium">{w.status}.</span> {w.note}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="flex justify-end px-5 py-4">
        {last ? (
          <Button variant="brand" onClick={onDeployed}>
            <Rocket />
            Deploy tonight
          </Button>
        ) : (
          <Button variant="brand" onClick={onDayPasses}>
            <Hourglass />
            Wait another day
          </Button>
        )}
      </div>
    </StepCard>
  );
}

function DeployedStep({ code, onNext }: { code: string; onNext: () => void }) {
  const waited = DAYS.deployed - DAYS.code;
  return (
    <StepCard
      title="Live in production"
      why={`Your one-line change reached customers on ${longDateOf(DAYS.deployed)}, ${waited} business days after you wrote it. The sprint it was meant for ended a week ago.`}
    >
      <BrowserFrame code={code} address="globalcorp-outfitters.com" className="h-72" />
      <dl className="grid divide-y text-sm sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        {(
          [
            ["Writing the code", "Under an hour"],
            ["Waiting", `${waited} business days`],
            ["Tickets filed", "2 ServiceNow, 1 Jira"],
            ["Teams involved", "4"],
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="px-5 py-2.5">
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className="font-medium">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap items-center justify-end gap-3 px-5 py-4">
        <span className="text-sm text-red-700 dark:text-red-400">You’re already {DAYS_BEHIND} days behind in the next sprint.</span>
        <Button variant="brand" onClick={onNext}>
          Start next development cycle
          <ArrowRight />
        </Button>
      </div>
    </StepCard>
  );
}

function NextCycleStep({ warRoom, onJoin, onRestart }: { warRoom: boolean; onJoin: () => void; onRestart: () => void }) {
  const [texted, setTexted] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setTexted(true), 1600);
    return () => clearTimeout(t);
  }, []);

  if (warRoom) {
    return (
      <StepCard
        title="To be continued…"
        why="You join the call. Forty people are on it, and the first question is who approved the change."
      >
        <div className="flex justify-end px-5 py-4">
          <Button variant="outline" onClick={onRestart}>
            <RotateCcw />
            Start over
          </Button>
        </div>
      </StepCard>
    );
  }

  return (
    <StepCard
      title={`Sprint ${sprintOf(NEXT_CYCLE_DAY)}, day ${DAYS_BEHIND + 1}`}
      why={`The new sprint started on ${longDateOf(NEXT_CYCLE_DAY - DAYS_BEHIND)}, while you were still shipping the last one. You open your editor to start on the next ticket…`}
    >
      <div className="px-5 py-8">
        {texted ? (
          <PhoneText
            from="GC Major Incident Mgmt"
            time="7:42 AM"
            text="URGENT: Sev 1. Checkout is down on globalcorp-outfitters.com. A critical vulnerability was found in the storefront-web release from last week. Join the war room call now."
          >
            <Button variant="destructive" className="w-full" onClick={onJoin}>
              <Phone />
              Join the war room
            </Button>
          </PhoneText>
        ) : (
          <p className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            Opening your editor…
          </p>
        )}
      </div>
    </StepCard>
  );
}
