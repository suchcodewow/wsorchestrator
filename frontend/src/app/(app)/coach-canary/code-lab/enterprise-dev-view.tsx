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
  ExternalLink,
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
import { BrowserFrame, StepCard } from "./code-lab-view";
import "./code-lab.css";
import { DiffView } from "./diff-view";
import "./enterprise-dev.css";
import { BuildErrorWiki, Compose, IncidentRecord, MailWindow, PhoneText, TicketForm, type Email } from "./enterprise-tools";
import { recordRun } from "./record-run";
import { SprintTimeline, dayFraction, type Drive } from "./sprint-timeline";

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
const PLATFORM = { name: "Dana Okafor", email: "PLTFRM_ENGOPS_DL2@exch03.na.globalcorp.com" };
const BOT = { name: "GCB Build Notifications", email: "gcb-noreply@globalcorp.com" };

/** What the timeline's marker says the day went on. */
function markerLabel(stage: Stage, warRoom: boolean, approved: boolean): string {
  switch (stage) {
    case "branch":
    case "edit":
    case "commit":
    case "push":
    case "pr":
      return "Write code";
    case "review":
      return approved ? "Approved" : "Waiting for review";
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
  /** Steps taken since the day began; saved progress from before this existed has none. */
  step?: number;
  branch: string | null;
  code: string;
  commit: { hash: string; message: string } | null;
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
      (p.step === undefined || typeof p.step === "number") &&
      typeof p.code === "string" &&
      (p.branch === null || typeof p.branch === "string") &&
      (p.commit === null || (typeof p.commit?.hash === "string" && typeof p.commit.message === "string")) &&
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

/** `onExit` closes the experience, back to the list, once it is finished. */
export function EnterpriseDevView({ author, onExit }: { author: string; onExit?: () => void }) {
  // Saved progress lives in the browser, so it can only be read once the page has hydrated; until then, draw nothing
  // rather than the first step.
  const hydrated = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
  if (!hydrated) return <div className="cl" />;
  return <EnterpriseDevSession author={author} onExit={onExit} />;
}

/** Where a person's progress is saved. */
export const enterpriseDevProgressKey = (author: string) => `enterprise-dev-progress:${author}`;

function EnterpriseDevSession({ author, onExit }: { author: string; onExit?: () => void }) {
  const storageKey = enterpriseDevProgressKey(author);
  const [initial] = useState(() => loadProgress(storageKey));
  const [stage, setStage] = useState<Stage>(initial?.stage ?? "branch");
  const [day, setDay] = useState<number>(initial?.day ?? DAYS.code);
  const [branch, setBranch] = useState<string | null>(initial?.branch ?? null);
  const [code, setCode] = useState(initial?.code ?? START_CODE);
  const [commit, setCommit] = useState<{ hash: string; message: string } | null>(initial?.commit ?? null);
  const [mailRecs, setMailRecs] = useState<MailRec[]>(initial?.mailRecs ?? []);
  const [openEmail, setOpenEmail] = useState(initial?.openEmail ?? "");
  const [firstGroup, setFirstGroup] = useState(initial?.firstGroup ?? "");
  const [warRoom, setWarRoom] = useState(initial?.warRoom ?? false);
  const topRef = useRef<HTMLDivElement>(null);

  /** Steps taken since the day began: each moves the timeline on a little, and a new day starts it again. */
  const [step, setStep] = useState(initial?.step ?? 0);
  // While waiting for approvals the review step drives the timeline itself, day by day, and says when both approvals are in.
  const [drive, setDrive] = useState<Drive | null>(null);
  const [approved, setApproved] = useState(false);
  const clock = useCallback((d: number, dr: Drive) => {
    setDay(d);
    setDrive(dr);
  }, []);
  /** The Platform Team's answer comes in a day and a bit after the ticket number was sent: the timeline stops there, and the step moves on. */
  const onReply = useCallback(() => {
    setMailRecs((all) => [...all, { id: "wrong" }]);
    setOpenEmail("wrong");
    setDrive(null);
    setStep(REPLY_STEP);
  }, []);
  const onApproved = useCallback(() => {
    setApproved(true);
    setStep(APPROVED_STEP);
  }, []);
  const mail = (...recs: MailRec[]) => {
    setMailRecs((all) => [...all, ...recs]);
    setOpenEmail(recs.at(-1)!.id);
  };
  /** Moves on, and brings the new step's top into view: the steps are tall, and the last one's button is at its bottom. */
  const go = (next: Stage, nextDay?: number) => {
    setStage(next);
    if (nextDay !== undefined && nextDay !== day) {
      setDay(nextDay);
      setStep(0);
    } else setStep((s) => s + 1);
    requestAnimationFrame(() => topRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
  };

  const restart = () => {
    setStage("branch");
    setDay(DAYS.code);
    setStep(0);
    setDrive(null);
    setApproved(false);
    setBranch(null);
    setCode(START_CODE);
    setCommit(null);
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
            body: <PlatformReply>Got the ticket. It&apos;s fixed. Try your build again.</PlatformReply>,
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
        const progress: Progress = {
          v: PROGRESS_VERSION,
          stage,
          day,
          step,
          branch,
          code,
          commit,
          mailRecs,
          openEmail,
          firstGroup,
          warRoom,
        };
        localStorage.setItem(storageKey, JSON.stringify(progress));
      }
    } catch {
      // Storage full or blocked: the experience still works, it just won't survive a reload.
    }
  }, [storageKey, stage, day, step, branch, code, commit, mailRecs, openEmail, firstGroup, warRoom]);

  const sprint = stage === "next-cycle" ? sprintOf(NEXT_CYCLE_DAY) : 1;
  const mailbox = (children?: ReactNode) => (
    <MailWindow emails={emails} openId={openEmail} onOpen={setOpenEmail}>
      {children}
    </MailWindow>
  );

  return (
    <div className="cl space-y-5">
      {/* Flush under the window's title bar: the margin pulls it up into the scroll area's 24px of padding, and the offset
          matches it, because a sticky element stops at the padding's edge rather than at the top of the scroll area. */}
      <div className="sticky -top-6 z-20 -mt-6 ml-[calc(50%-50cqw)] w-[100cqw]">
        <SprintTimeline
          day={day}
          sprint={sprint}
          label={markerLabel(stage, warRoom, approved)}
          step={step}
          drive={
            stage === "review" || stage === "waiting" || stage === "queued" || stage === "jira-wait" || stage === "ticket-wrong"
              ? drive
              : null
          }
          concerned={day >= DAYS.emailPlatform && stage !== "waiting"}
        />
      </div>
      {/* Each step scrolls to here, clear of the pinned timeline, which is about 150px tall. */}
      <div ref={topRef} className="scroll-mt-48" />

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
            go("push");
          }}
        />
      )}

      {stage === "push" && branch && commit && (
        <PushStep
          branch={branch}
          commit={commit}
          onPushed={() => {
            go("pr");
          }}
        />
      )}

      {stage === "pr" && branch && commit && (
        <PrStep
          branch={branch}
          defaultTitle={commit.message}
          onOpen={() => {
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
          startAt={dayFraction(step)}
          onClock={clock}
          onApproved={onApproved}
          onMerge={() => {
            setDrive(null);
            go("queued");
          }}
        />
      )}

      {stage === "queued" && (
        <QueuedStep
          day={day}
          from={dayFraction(step)}
          to={dayFraction(step + 1)}
          onClock={clock}
          onMail={() => {
            mail({ id: "failed", day });
            setDrive(null);
            go("failed");
          }}
        />
      )}

      {stage === "failed" && (
        <StepCard
          title="Your build failed"
          why="Your build failed- but there is no way to tell from this email why. Click the link to try the troubleshooting guide.  Hopefully it helps!"
        >
          <div className="px-5 py-4">{mailbox()}</div>
          <p className="px-5 py-3 text-right text-sm">
            Click the <span className="font-medium">go/build-errors</span> link in the email above to open the troubleshooting guide.
          </p>
        </StepCard>
      )}

      {stage === "wiki" && (
        <StepCard
          title="Troubleshoot the build failure"
          why={
            <>
              The Platform Engineering Team is overwhelmed with work- so they created this website of self-service troubleshooting guides.
              Search for the error code in the email,{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 text-xs text-foreground">{ERROR_CODE}</code>, and open the related article to
              get instructions.
            </>
          }
        >
          <div className="px-5 py-4">
            <BuildErrorWiki
              nudgeAfter={2}
              onGiveUp={() => go("ticket1")}
              nudge={
                <Narrator>
                  It doesn&apos;t look like any of these match. You will have to submit a ticket to the platform team. Click &quot;my issue
                  isn&apos;t listed&quot; below to create a ticket.
                </Narrator>
              }
            />
          </div>
        </StepCard>
      )}

      {stage === "ticket1" && (
        <StepCard
          title="Ugh.  Here we go! Open a ticket"
          why={
            <>
              These ticket systems can be archaic and unintuitive. They are often setup by very knowledgeable, technically minded people!
              But they often don&apos;t consider that the people submitting tickets won&apos;t have their knowledge. But still, missing a
              detail could delay your ticket for days. Or worse- assigning a ticket to the wrong group could mean your ticket is never even
              seen. Sorry about that. Good luck!
              <br />
              <br />
              To give you a fighting chance, things you are confident about are shown on the right.
            </>
          }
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
        <WaitingStep
          day={day}
          group={firstGroup}
          startAt={dayFraction(step)}
          onClock={clock}
          onEmail={() => {
            setDrive(null);
            go("email-platform", DAYS.emailPlatform);
          }}
        />
      )}

      {stage === "email-platform" && (
        <StepCard
          title="Email the Platform Team"
          why={
            <>
              You ask around until you find someone else who had this issue. Luckily, they saved the post-it note someone else gave them
              with the right email address on it.
              <br />
              <br />
              Mercifully, I typed up the email for you. Click Send.
            </>
          }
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
              You catch a break! The Platform Team wrote back quickly. Reply with your ticket number and send it. It’s on your ServiceNow
              ticket: <code className="rounded bg-muted px-1.5 py-0.5 text-xs text-foreground">{FIRST_TICKET}</code>.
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
                  mail({ id: "replied", day, text });
                  go("ticket-wrong");
                }}
              />,
            )}
          </div>
        </StepCard>
      )}

      {stage === "ticket-wrong" && !mailRecs.some((r) => r.id === "wrong") && (
        <ReplyWaitStep day={day} startAt={dayFraction(step)} onClock={clock} onReply={onReply} mailbox={mailbox()} />
      )}

      {stage === "ticket-wrong" && mailRecs.some((r) => r.id === "wrong") && (
        <StepCard
          title="WHAT?! Nobody even saw the ticket?!"
          why="It turns out the ticket wasn't assigned to the correct team. It didn't have the right fields either- so you'll have to start over. "
        >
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
          title="Opening a ticket... take TWO"
          why={
            <>
              So you learned the ticket goes to{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 text-xs text-foreground">{RIGHT_GROUP}</code>, and the description has the
              error code and your build stack (the storefront builds with {BUILD_STACK}).
              <br />
              <br />I can&apos;t BEGIN to tell you how real this process is. Have an engineer friend you know run this exercise. The realism
              will trigger post traumatic stress. I PROMISE.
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
                // The day starts a little in, so the line has gone far enough for the sun to be back up.
                setStep(1);
              }}
            />
          </div>
        </StepCard>
      )}

      {stage === "retry" && (
        <RetryStep
          mailbox={mailbox()}
          onPassed={() => {
            go("jira");
          }}
        />
      )}

      {stage === "jira" && (
        <StepCard
          title="Request a deployment"
          why={
            <>
              The build passed, but deployments are handled by an entirely different team: Cloud Engineering. They haven&apos;t made the
              hand-off automatic so it&apos;s up to the developer to put in ANOTHER request.
              <br />
              <br />
              On top of another manual task, Cloud Engineering uses Jira instead of Service Now. As a developer, you have to figure out
              ANOTHER system. Like before- some answers you know.
            </>
          }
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
          startAt={dayFraction(step)}
          onClock={clock}
          onDeployed={() => {
            setDrive(null);
            go("deployed", DAYS.deployed);
          }}
        />
      )}

      {stage === "deployed" && (
        <DeployedStep
          code={code}
          onNext={() => {
            recordRun({ experience: "enterprise-developer" });
            // Done: nothing is left to resume, so the next visit starts from the top.
            localStorage.removeItem(storageKey);
            onExit?.();
          }}
        />
      )}

      {stage === "next-cycle" && <NextCycleStep warRoom={warRoom} onJoin={() => setWarRoom(true)} onRestart={restart} />}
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
          This might look familiar! First step is to create a branch (a copy) of the code on your computer to edit.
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
      why={<>One change this time: {task.label.charAt(0).toLowerCase() + task.label.slice(1)}.</>}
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
      why="A commit saves your copy of the change.  The default commit message here is a good example of following best practice.  It ties the code change back to the request- but feel free to change if you are feeling saaaaaaucy!"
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

/** How long a whole day takes to cross while waiting for the reviewers, in milliseconds. */
const REVIEW_DAY_MS = 6000;
/** Where the line stops once both approvals are in: about two thirds through the day, and where the next step carries on from. */
const APPROVED_STEP = 4;

/** How long a wait sits still before the days begin to go by, in milliseconds. */
const WAIT_FIRST_MS = 12_000;

/** One beat of a wait: the line goes to `at` of the way through `day` over `ms`, and after `wait` the count of things shown becomes `reveal`. */
type Beat = { day: number; at: number; ms: number; wait: number; reveal?: number; concerned?: boolean };

/** Where the sun sets and rises again, as shares of a day: a run is cut there so the timeline's sky can turn just as the line reaches them. */
const SKY_STOPS = [1 / 6, 7 / 8];

/** The line runs on from `from` to `to` through `day` at a steady pace, in beats cut at the sky's turning points, `extra` on the last. */
function runBeats(day: number, from: number, to: number, extra: Partial<Beat> = {}, dayMs = REVIEW_DAY_MS): Beat[] {
  const cuts = [from, ...SKY_STOPS.filter((c) => c > from && c < to), to];
  return cuts.slice(1).map((end, k) => {
    const ms = (end - cuts[k]) * dayMs;
    return { day, at: end, ms, wait: ms, ...(k === cuts.length - 2 ? extra : {}) };
  });
}
/** The line carries on into the start of the next day. A moment, so the run after starts from there. */
const nextDayBeat = (day: number): Beat => ({ day: day + 1, at: 0, ms: 0, wait: 50 });

/**
 * The days spent waiting for approvals, as the timeline shows them: the line
 * runs on at a steady pace through the days, never stopping; the timeline's sky
 * turns by itself as it passes seven eighths of a day and a sixth of the next. A third of the way through the second day the
 * first reviewer says not today; on the third, the two approvals come in at a
 * third and two thirds of the way through. A reload starts the day it was on.
 */
function reviewBeats(startDay: number, startAt: number): Beat[] {
  const [d1, d2, d3] = [DAYS.code, DAYS.code + 1, DAYS.approved];
  const end = dayFraction(APPROVED_STEP);
  if (startDay >= d3) return [{ day: d3, at: end, ms: 0, wait: 0, reveal: 3 }];
  return [
    // A fresh start sits still a while before the days begin to go by.
    ...(startDay <= d1
      ? [{ day: d1, at: startAt, ms: 0, wait: WAIT_FIRST_MS }, ...runBeats(d1, startAt, 1), nextDayBeat(d1)]
      : [{ day: d2, at: 0, ms: 0, wait: 50 }]),
    ...runBeats(d2, 0, 1 / 3, { reveal: 1 }),
    ...runBeats(d2, 1 / 3, 1),
    nextDayBeat(d2),
    ...runBeats(d3, 0, 1 / 3, { reveal: 2 }),
    ...runBeats(d3, 1 / 3, end, { reveal: 3 }),
  ];
}

/**
 * The days spent waiting for the ticket to be picked up: the same steady line
 * as the approvals. Halfway through the fourth and the fifth the day's line
 * appears in the ticket, and a little later the sun starts to worry and the
 * button to email the Platform Team shows. A reload picks up the day it was on.
 */
function waitingBeats(startDay: number, startAt: number): Beat[] {
  const [d1, d2, d3] = [DAYS.firstTicket, DAYS.firstTicket + 1, DAYS.firstTicket + 2];
  const worry = dayFraction(APPROVED_STEP);
  if (startDay >= d3) return [{ day: d3, at: worry, ms: 0, wait: 0, reveal: 4, concerned: true }];
  return [
    ...(startDay <= d1 ? [...runBeats(d1, startAt, 1), nextDayBeat(d1)] : [{ day: d2, at: 0, ms: 0, wait: 50 }]),
    ...runBeats(d2, 0, 1 / 2, { reveal: 2 }),
    ...runBeats(d2, 1 / 2, 1),
    nextDayBeat(d2),
    ...runBeats(d3, 0, 1 / 2, { reveal: 3 }),
    ...runBeats(d3, 1 / 2, worry, { reveal: 4, concerned: true }),
  ];
}

/** How long a day takes to cross while waiting on the deployment, which is a long wait: quicker than the others. */
const DEPLOY_DAY_MS = 3000;
/** Where the line is, as steps into the day, once the Platform Team's answer is in: a little before the middle of it. */
const REPLY_STEP = 2;

/** The line runs on from the day the ticket number went out to the middle of the next, when the answer comes in. */
function replyBeats(startDay: number, startAt: number): Beat[] {
  const [d1, d2] = [DAYS.askedForNumber, DAYS.ticketWrong];
  const arrive = dayFraction(REPLY_STEP);
  if (startDay >= d2) return [{ day: d2, at: arrive, ms: 0, wait: 0, reveal: 1 }];
  return [...runBeats(d1, startAt, 1), nextDayBeat(d1), ...runBeats(d2, 0, arrive, { reveal: 1 })];
}

function ReplyWaitStep({
  day,
  startAt,
  onClock,
  onReply,
  mailbox,
}: {
  day: number;
  startAt: number;
  onClock: (day: number, drive: Drive) => void;
  onReply: () => void;
  mailbox: ReactNode;
}) {
  const [start] = useState(() => ({ day, at: startAt }));
  useEffect(() => {
    const beats = replyBeats(start.day, start.at);
    let k = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = () => {
      const b = beats[k++];
      if (!b) return;
      onClock(b.day, { at: b.at, ms: b.ms });
      timer = setTimeout(() => {
        if (b.reveal !== undefined) onReply();
        else next();
      }, b.wait);
    };
    next();
    return () => clearTimeout(timer);
  }, [start, onClock, onReply]);
  return (
    <StepCard title="Waiting for a reply" why="Your answer is on its way!">
      <div className="px-5 py-4">{mailbox}</div>
    </StepCard>
  );
}

/**
 * The days spent waiting on the deployment request: the line rolls on through
 * each day, and that day's note appears in the request halfway through it.
 * Once the last note is in, a little further on, the button to deploy shows.
 */
function deployBeats(startDay: number, startAt: number): Beat[] {
  const first = DAYS.jiraFiled;
  const last = first + JIRA_WAITS.length;
  const ready = dayFraction(APPROVED_STEP);
  if (startDay >= last) return [{ day: last, at: ready, ms: 0, wait: 0, reveal: JIRA_WAITS.length + 1 }];
  const beats: Beat[] = [];
  for (let d = Math.max(startDay, first); d <= last; d++) {
    if (d === first) beats.push(...runBeats(d, startDay <= first ? startAt : 0, 1, {}, DEPLOY_DAY_MS));
    else {
      const final = d === last;
      beats.push(
        ...runBeats(d, 0, 1 / 2, { reveal: d - first }, DEPLOY_DAY_MS),
        ...runBeats(d, 1 / 2, final ? ready : 1, final ? { reveal: JIRA_WAITS.length + 1 } : {}, DEPLOY_DAY_MS),
      );
    }
    if (d < last) beats.push(nextDayBeat(d));
  }
  return beats;
}

function ReviewStep({
  day,
  author,
  branch,
  commit,
  startAt,
  onClock,
  onApproved,
  onMerge,
}: {
  day: number;
  author: string;
  branch: string;
  commit: { hash: string; message: string };
  /** How far through the day the line was when the pull request was opened. */
  startAt: number;
  /** Moves the timeline: the day, and where in it. */
  onClock: (day: number, drive: Drive) => void;
  onApproved: () => void;
  onMerge: () => void;
}) {
  // Where the wait starts is read once: the beats then move the day on themselves.
  const [start] = useState(() => ({ day, at: startAt }));
  const [shown, setShown] = useState(start.day >= DAYS.approved ? 3 : 0);
  const approved = shown >= 3;
  useEffect(() => {
    const beats = reviewBeats(start.day, start.at);
    let k = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = () => {
      const b = beats[k++];
      if (!b) return;
      onClock(b.day, { at: b.at, ms: b.ms });
      timer = setTimeout(() => {
        if (b.reveal !== undefined) {
          setShown(b.reveal);
          if (b.reveal >= 3) onApproved();
        }
        next();
      }, b.wait);
    };
    next();
    return () => clearTimeout(timer);
  }, [start, onClock, onApproved]);

  const reviews = [
    { who: "Marcus Lee", note: "In PI planning all day. Will look tomorrow.", on: DAYS.code + 1 },
    { who: "Sofia Brandt", note: "Approved. Looks fine to me.", on: DAYS.approved },
    { who: "Marcus Lee", note: "Approved.", on: DAYS.approved },
  ].slice(0, shown);

  return (
    <StepCard
      title={approved ? "Approved, two days later" : "Hang tight!  Your change is waiting for approvals."}
      why={
        approved
          ? "PHEW!  That took a while.  Company policy requires two approvals from the storefront team- but it turns out everyone on that team was pulled into a security incident for the last two days."
          : "Your pull request needs two approvals from the storefront-approvers group. Wait for the team to approve."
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

/** How long each line takes to arrive, and so how long the timeline takes to move on for it. */
const QUEUE_MS = 1100;
/** How long the pipeline sits there before the first hour goes by, in milliseconds. */
const QUEUE_FIRST_MS = 12_000;

function QueuedStep({
  day,
  from,
  to,
  onClock,
  onMail,
}: {
  day: number;
  /** Where the line is when the wait starts, and where the next step will carry on from. */
  from: number;
  to: number;
  onClock: (day: number, drive: Drive) => void;
  onMail: () => void;
}) {
  const [shown, setShown] = useState(1);
  // Each hour that passes moves the timeline on a little, ending where the next step picks it up.
  useEffect(() => {
    onClock(day, { at: from + ((to - from) * (shown - 1)) / (QUEUE.length - 1), ms: QUEUE_MS });
  }, [shown, day, from, to, onClock]);
  useEffect(() => {
    if (shown >= QUEUE.length) return;
    const t = setTimeout(() => setShown((s) => s + 1), shown === 1 ? QUEUE_FIRST_MS : QUEUE_MS);
    return () => clearTimeout(t);
  }, [shown]);
  const arrived = shown >= QUEUE.length;
  return (
    <StepCard
      title="Waiting for the application build pipeline"
      why="You overheard that the build pipeline typically takes around 30 minutes to complete. You don't have access to the build tool to watch- so just hang tight!"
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
        <button
          type="button"
          onClick={onGuide}
          className="inline-flex cursor-pointer items-center gap-1 font-medium text-brand underline underline-offset-2"
        >
          go/build-errors
          <ExternalLink className="size-3.5" aria-hidden />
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

function WaitingStep({
  day,
  group,
  startAt,
  onClock,
  onEmail,
}: {
  day: number;
  group: string;
  startAt: number;
  onClock: (day: number, drive: Drive) => void;
  onEmail: () => void;
}) {
  const [start] = useState(() => ({ day, at: startAt }));
  // How many lines of the ticket are showing: its creation, then one for each day without an answer.
  const [shown, setShown] = useState(start.day >= DAYS.firstTicket + 2 ? 4 : start.day > DAYS.firstTicket ? 2 : 1);
  useEffect(() => {
    const beats = waitingBeats(start.day, start.at);
    let k = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = () => {
      const b = beats[k++];
      if (!b) return;
      onClock(b.day, { at: b.at, ms: b.ms, concerned: b.concerned });
      timer = setTimeout(() => {
        if (b.reveal !== undefined) setShown(b.reveal);
        next();
      }, b.wait);
    };
    next();
    return () => clearTimeout(timer);
  }, [start, onClock]);

  const all = [
    `${shortDateOf(DAYS.firstTicket)}: Incident created. Routed to ${group}.`,
    ...[1, 2].map((k) => `${shortDateOf(DAYS.firstTicket + k)}: No update. SLA timer paused (“awaiting assignment”).`),
  ];
  const updates = all.slice(0, Math.min(shown, 3));
  const worried = shown >= 4;
  return (
    <StepCard title="Wait for someone to pick it up" why="Your ticket is in... waiting for someone to work on it.">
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
      {worried && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-4">
          <p className="max-w-xl">Frustrated after 2 days of waiting- you need to do SOMETHING. Time to email them!</p>
          <Button variant="brand" onClick={onEmail}>
            <Mail />
            Email the Platform Team
          </Button>
        </div>
      )}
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
    <StepCard
      title="Manually kick off the build again"
      why={
        <>
          The Platform Team is often too busy or unable to restart a pipeline build. It&apos;s not even really clear from their response
          below what they fixed. But there isn&apos;t time to get everyone together to improve this- let alone try to diagnose what
          happened.
          <br />
          <br />
          You are about to miss your release window. Get that build restarted!
        </>
      }
    >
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
            PHEW! Finally. Now to request deployment
          </Button>
        ) : (
          <Button variant="brand" disabled={done !== null} onClick={() => setDone(0)}>
            {done === null ? <RotateCcw /> : <Loader2 className="animate-spin" />}
            {done === null ? "Start the build" : "Building…"}
          </Button>
        )}
      </div>
    </StepCard>
  );
}

// ---------------------------------------------------------------- the deployment

function JiraWaitStep({
  day,
  startAt,
  onClock,
  onDeployed,
}: {
  day: number;
  startAt: number;
  onClock: (day: number, drive: Drive) => void;
  onDeployed: () => void;
}) {
  const [start] = useState(() => ({ day, at: startAt }));
  // How many notes are in: one a day from the day after the request went in, then one more for the deploy button.
  const [shown, setShown] = useState(Math.min(Math.max(0, start.day - DAYS.jiraFiled - 1), JIRA_WAITS.length + 1));
  useEffect(() => {
    const beats = deployBeats(start.day, start.at);
    let k = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = () => {
      const b = beats[k++];
      if (!b) return;
      onClock(b.day, { at: b.at, ms: b.ms });
      timer = setTimeout(() => {
        if (b.reveal !== undefined) setShown(b.reveal);
        next();
      }, b.wait);
    };
    next();
    return () => clearTimeout(timer);
  }, [start, onClock]);
  const at = Math.min(shown, JIRA_WAITS.length);
  const last = shown > JIRA_WAITS.length;
  const status = at === 0 ? "Open" : JIRA_WAITS[at - 1]!.status;
  return (
    <StepCard
      title="Wait for the deployment"
      why={
        last ? (
          <>
            Looking below, you can see several other manual processes were required. We&apos;re saving you the pain of walking through them
            here! But these could add on days or weeks of waiting- and mean hours or days of work for you.
            <br />
            <br />
            This is nearly the end- but take a second, at least, to click Deploy and enjoy seeing your change in production.
          </>
        ) : (
          "Your request is in the Release team’s queue. You guessed it... hang tight."
        )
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
      {last && (
        <div className="flex justify-end px-5 py-4">
          <Button variant="brand" onClick={onDeployed}>
            <Rocket />
            Deploy!
          </Button>
        </div>
      )}
    </StepCard>
  );
}

function DeployedStep({ code, onNext }: { code: string; onNext: () => void }) {
  const waited = DAYS.deployed - DAYS.code;
  return (
    <StepCard
      title="Finally in production!"
      why={
        <>
          There it is! A change of 75 to 50! Wow! Hopefully you enjoyed your first two weeks at Globalcorp! Because, unfortunately,
          you&apos;re already almost a week behind in working on the sprint that started Monday.
          <br />
          <br />
          Can you... uuuuuuh... go ahead and come in on Saturday. to... uuuuuuuuhhh help catch up?
        </>
      }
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
          END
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
