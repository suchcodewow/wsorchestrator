/** Google Meetings: whom each picked calendar meeting invites to which occurrence, who Zoom saw join, and the Current tab's marks. */

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  facilitatorsFor,
  audienceLabel,
  audienceOf,
  bootcampLastDay,
  cleanMeetingName,
  hasTimezoneRange,
  inTimezoneRange,
  inviteWindow,
  inviteWindowLabel,
  inWindow,
  outsideWorkingHours,
  offsetHour,
  timezoneRangeLabel,
  joinedFrom,
  meetingKey,
  meetingMark,
  mergeAttendees,
  addDays,
  planMeeting,
  rewriteZoomLink,
  sameGuests,
  windowsFor,
  zoomMeetingIdIn,
  type InviteWindow,
  type MeetingBootcamp,
  type Member,
  type PlanInvite,
  type PlanOccurrence,
} from "../../src/lib/evals/meeting-plan";

const COHORT: Member[] = [
  { email: "Ana.Sales@harness.io", stage: "bootcamp", track: "sales" },
  { email: "ben.eng@harness.io", stage: "bootcamp", track: "engineer" },
  { email: "cy.sales@harness.io", stage: "intermediate", track: "sales" },
  { email: "di.eng@harness.io", stage: "intermediate", track: "engineer" },
];

test("a meeting is for its stage and track, and the track may be both", () => {
  assert.deepEqual(audienceOf({ stage: "bootcamp", track: "sales" }, COHORT), ["ana.sales@harness.io"]);
  assert.deepEqual(audienceOf({ stage: "bootcamp", track: "both" }, COHORT), ["ana.sales@harness.io", "ben.eng@harness.io"]);
  assert.deepEqual(audienceOf({ stage: "intermediate", track: "both" }, COHORT), ["cy.sales@harness.io", "di.eng@harness.io"]);
});

test("an intermediate meeting is also for anyone who RSVP'd to the bootcamp, and a bootcamp meeting for no intermediate", () => {
  const cohort: Member[] = [...COHORT, { email: "ed.sales@harness.io", stage: "bootcamp", track: "sales", rsvpd: true }];
  assert.deepEqual(audienceOf({ stage: "intermediate", track: "sales" }, cohort), ["cy.sales@harness.io", "ed.sales@harness.io"]);
  assert.deepEqual(audienceOf({ stage: "bootcamp", track: "sales" }, cohort), ["ana.sales@harness.io", "ed.sales@harness.io"]);
  assert.deepEqual(
    audienceOf({ stage: "bootcamp", track: "sales" }, [{ email: "cy@harness.io", stage: "intermediate", track: "sales", rsvpd: true }]),
    [],
  );
});

test("audiences read as a person would say them", () => {
  assert.equal(audienceLabel("bootcamp", "sales"), "Bootcamp Sales");
  assert.equal(audienceLabel("bootcamp", "engineer"), "Bootcamp Engineers");
  assert.equal(audienceLabel("intermediate", "both"), "Intermediate, both tracks");
});

/* ------------------------------------------------------------------ */
/* Invite windows                                                      */
/* ------------------------------------------------------------------ */

const BOOTCAMP: MeetingBootcamp = { startDate: "2026-11-02", lastDay: "2026-11-05", nextIntermediate: "2027-02-01" };

test("a bootcamp's last day is where its later-ending class ends", () => {
  const classes = (btcDays: number | null, intDays: number | null, intStartDay = 1) => ({ btcDays, intDays, btcStartDay: 1, intStartDay });
  assert.equal(bootcampLastDay("2026-11-02", classes(4, 3)), "2026-11-05");
  assert.equal(bootcampLastDay("2026-11-02", classes(3, 5)), "2026-11-06");
  assert.equal(bootcampLastDay("2026-11-02", classes(4, null)), "2026-11-05");
  // An intermediate starting on day 3 for three days ends on day 5.
  assert.equal(bootcampLastDay("2026-11-02", classes(4, 3, 3)), "2026-11-06");
  assert.equal(bootcampLastDay("2026-11-02", classes(null, 2)), "2026-11-03");
});

test("an intermediate meeting waits until after the bootcamp for anyone at it, and runs until the next intermediate class", () => {
  const after: InviteWindow = { notBefore: "2026-11-06", cutoff: "2027-02-01" };
  const before: InviteWindow = { notBefore: null, cutoff: "2026-11-02" };
  assert.deepEqual(inviteWindow("intermediate", { stage: "bootcamp" }, BOOTCAMP), after);
  assert.deepEqual(
    inviteWindow("intermediate", { stage: "intermediate", btcDate: "2026-11-02" }, BOOTCAMP),
    after,
    "graduated at this bootcamp",
  );
  assert.deepEqual(
    inviteWindow("intermediate", { stage: "intermediate", btcDate: "2026-08-03" }, BOOTCAMP),
    before,
    "takes INT at this bootcamp",
  );
  assert.deepEqual(inviteWindow("intermediate", { stage: "intermediate" }, BOOTCAMP), before);
  assert.deepEqual(inviteWindow("bootcamp", { stage: "bootcamp" }, BOOTCAMP), before);
  assert.deepEqual(inviteWindow("intermediate", { stage: "bootcamp" }, { ...BOOTCAMP, nextIntermediate: null }), {
    notBefore: "2026-11-06",
    cutoff: "9999-12-31",
  });
});

test("a window reads as a person would say it", () => {
  assert.equal(inviteWindowLabel({ notBefore: null, cutoff: "2026-11-02" }), "before the bootcamp starts on 2026-11-02");
  assert.equal(inviteWindowLabel({ notBefore: "2026-11-06", cutoff: "9999-12-31" }), "from 2026-11-06, after the bootcamp");
  assert.equal(
    inviteWindowLabel({ notBefore: "2026-11-06", cutoff: "2027-02-01" }),
    "from 2026-11-06, after the bootcamp, until the next intermediate class on 2027-02-01",
  );
});

test("each person's window is read from their row in the meeting's own stage", () => {
  const tester: Member[] = [
    { email: "T@harness.io", stage: "bootcamp", track: "sales", rsvpd: true },
    { email: "t@harness.io", stage: "intermediate", track: "sales" },
  ];
  assert.deepEqual(
    [...windowsFor({ stage: "intermediate", track: "sales" }, tester, BOOTCAMP)],
    [["t@harness.io", { notBefore: null, cutoff: "2026-11-02" }]],
  );
  assert.deepEqual(
    [...windowsFor({ stage: "intermediate", track: "sales" }, [...tester].reverse(), BOOTCAMP)],
    [["t@harness.io", { notBefore: null, cutoff: "2026-11-02" }]],
  );
  assert.deepEqual([...windowsFor({ stage: "bootcamp", track: "sales" }, tester, BOOTCAMP).keys()], ["t@harness.io"]);
});

test("names match whatever their case or spacing", () => {
  assert.equal(meetingKey("  Pitch   Practice "), meetingKey("pitch practice"));
  assert.equal(cleanMeetingName("  Pitch   Practice "), "Pitch Practice");
});

test("the guest list keeps who is there, adds who is missing, and drops only those the sync added", () => {
  const current = [
    { email: "kept@harness.io", responseStatus: "accepted" },
    { email: "dropped@harness.io", responseStatus: "needsAction" },
    { email: "by.hand@harness.io", responseStatus: "tentative" },
  ];
  const merged = mergeAttendees(current, ["kept@harness.io", "new@harness.io"], ["kept@harness.io", "dropped@harness.io"]);
  assert.deepEqual(merged, [
    { email: "kept@harness.io", responseStatus: "accepted" },
    { email: "by.hand@harness.io", responseStatus: "tentative" },
    { email: "new@harness.io" },
  ]);
});

test("a guest's reply survives a sync, whatever case Google spells their email in", () => {
  const merged = mergeAttendees([{ email: "Kept@Harness.io", responseStatus: "accepted" }], ["kept@harness.io"], ["kept@harness.io"]);
  assert.deepEqual(merged, [{ email: "Kept@Harness.io", responseStatus: "accepted" }]);
});

test("an invite holding the same people is left alone, since changing it emails every guest", () => {
  assert.equal(
    sameGuests([{ email: "B@harness.io" }, { email: "a@harness.io" }], [{ email: "a@harness.io" }, { email: "b@harness.io" }]),
    true,
  );
  assert.equal(sameGuests([{ email: "a@harness.io" }], [{ email: "a@harness.io" }, { email: "b@harness.io" }]), false);
});

/* ------------------------------------------------------------------ */
/* planMeeting                                                         */
/* ------------------------------------------------------------------ */

const NOW = new Date("2026-10-20T12:00:00Z");
const CUTOFF = "2026-11-02";
const occ = (id: string, iso: string, attendanceRead = false): PlanOccurrence => ({
  id,
  startsAt: new Date(iso),
  startDate: iso.slice(0, 10),
  attendanceRead,
});
const PAST = occ("past", "2026-10-13T16:00:00Z", true);
const NEXT = occ("next", "2026-10-22T16:00:00Z");
const LATER = occ("later", "2026-10-29T16:00:00Z");
const AFTER_BOOTCAMP = occ("after", "2026-11-05T16:00:00Z");
const ALL = [PAST, NEXT, LATER, AFTER_BOOTCAMP];
const invite = (occurrenceId: string, email: string, attendance: PlanInvite["attendance"] = null): PlanInvite => ({
  occurrenceId,
  email,
  role: "member",
  addedBySync: true,
  attendance,
});
const plan = (audience: string[], invites: PlanInvite[], marks: [string, boolean][] = [], occurrences = ALL) =>
  planMeeting({ audience, occurrences, invites, marks: new Map(marks), now: NOW, cutoff: CUTOFF });

test("someone not yet invited is invited to the next occurrence still to start", () => {
  const { outcomes, remove } = plan(["a@harness.io"], []);
  assert.deepEqual(outcomes.get("a@harness.io"), { kind: "invite", occurrenceId: "next", afterMiss: false });
  assert.deepEqual(remove, []);
});

const withStart = (days: number, startDate: string | null, occurrences = ALL) =>
  planMeeting({
    audience: ["a@harness.io"],
    occurrences,
    invites: [],
    marks: new Map(),
    now: NOW,
    cutoff: CUTOFF,
    minDaysAfterStart: days,
    startDates: new Map([["a@harness.io", startDate]]),
  }).outcomes.get("a@harness.io");

test("addDays moves a date across month ends", () => {
  assert.equal(addDays("2026-10-28", 5), "2026-11-02");
  assert.equal(addDays("2026-10-28", 0), "2026-10-28");
});

test("a start date plus the days holds back an occurrence that comes too soon", () => {
  assert.deepEqual(withStart(0, "2026-10-21"), { kind: "invite", occurrenceId: "next", afterMiss: false });
  assert.deepEqual(withStart(3, "2026-10-21"), { kind: "invite", occurrenceId: "later", afterMiss: false });
  // On the day it falls exactly: 22 + 7 = 29.
  assert.deepEqual(withStart(7, "2026-10-22"), { kind: "invite", occurrenceId: "later", afterMiss: false });
});

test("with none late enough before the bootcamp, the last one there is", () => {
  assert.deepEqual(withStart(30, "2026-10-21"), { kind: "invite", occurrenceId: "later", afterMiss: false });
});

test("someone with no start date is offered the first occurrence", () => {
  assert.deepEqual(withStart(30, null), { kind: "invite", occurrenceId: "next", afterMiss: false });
});

test("someone already invited stays where they are whatever the days", () => {
  const { outcomes } = planMeeting({
    audience: ["a@harness.io"],
    occurrences: ALL,
    invites: [invite("next", "a@harness.io")],
    marks: new Map(),
    now: NOW,
    cutoff: CUTOFF,
    minDaysAfterStart: 5,
    startDates: new Map([["a@harness.io", "2026-10-21"]]),
  });
  assert.deepEqual(outcomes.get("a@harness.io"), { kind: "invited", occurrenceId: "next" });
});

test("someone already invited to an occurrence still to come stays on it", () => {
  const { outcomes } = plan(["a@harness.io"], [invite("later", "a@harness.io")]);
  assert.deepEqual(outcomes.get("a@harness.io"), { kind: "invited", occurrenceId: "later" });
});

test("someone who missed theirs is invited to the next one after it", () => {
  const { outcomes } = plan(["a@harness.io"], [invite("past", "a@harness.io", "missed")]);
  assert.deepEqual(outcomes.get("a@harness.io"), { kind: "invite", occurrenceId: "next", afterMiss: true });
});

const declined = (occurrenceId: string, email: string): PlanInvite => ({ ...invite(occurrenceId, email), responseStatus: "declined" });

test("someone who declines is invited to the next occurrence at once, and stays on the one they declined", () => {
  const { outcomes, invite: added, remove } = plan(["a@harness.io"], [declined("next", "a@harness.io")]);
  assert.deepEqual(outcomes.get("a@harness.io"), { kind: "invite", occurrenceId: "later", afterMiss: false });
  assert.deepEqual(added, [{ email: "a@harness.io", occurrenceId: "later", afterMiss: false, afterDecline: true }]);
  assert.deepEqual(remove, []);
});

test("once moved on from a decline, they hold the next occurrence and nothing changes", () => {
  const { outcomes, invite: added, remove } = plan(["a@harness.io"], [declined("next", "a@harness.io"), invite("later", "a@harness.io")]);
  assert.deepEqual(outcomes.get("a@harness.io"), { kind: "invited", occurrenceId: "later" });
  assert.deepEqual(added, []);
  assert.deepEqual(remove, []);
});

test("accepting after all makes the later invite the spare one", () => {
  const { outcomes, remove } = plan(
    ["a@harness.io"],
    [{ ...invite("next", "a@harness.io"), responseStatus: "accepted" }, invite("later", "a@harness.io")],
  );
  assert.deepEqual(outcomes.get("a@harness.io"), { kind: "invited", occurrenceId: "next" });
  assert.deepEqual(
    remove.map((r) => r.occurrenceId),
    ["later"],
  );
});

test("declining the last occurrence in their window leaves none, and they stay on it", () => {
  const { outcomes, invite: added, remove } = plan(["a@harness.io"], [declined("later", "a@harness.io")]);
  assert.deepEqual(outcomes.get("a@harness.io"), { kind: "none_left" });
  assert.deepEqual(added, []);
  assert.deepEqual(remove, []);
});

test("an occurrence they declined does not hold them up once it has begun", () => {
  const begun = occ("begun", "2026-10-20T11:00:00Z");
  const { outcomes } = plan(["a@harness.io"], [declined("begun", "a@harness.io")], [], [begun, NEXT, LATER]);
  assert.deepEqual(outcomes.get("a@harness.io"), { kind: "invite", occurrenceId: "next", afterMiss: true });
});

test("someone who attended is done, and taken off any later occurrence", () => {
  const { outcomes, remove } = plan(["a@harness.io"], [invite("past", "a@harness.io", "attended"), invite("later", "a@harness.io")]);
  assert.deepEqual(outcomes.get("a@harness.io"), { kind: "attended" });
  assert.deepEqual(
    remove.map((r) => r.occurrenceId),
    ["later"],
  );
});

test("an occurrence on or after the bootcamp's first day is never offered", () => {
  const { outcomes } = plan(["a@harness.io"], [invite("past", "a@harness.io", "missed")], [], [PAST, AFTER_BOOTCAMP]);
  assert.deepEqual(outcomes.get("a@harness.io"), { kind: "none_left" });
});

test("an occurrence that is over waits on Zoom before anyone is moved on", () => {
  const begun = occ("begun", "2026-10-20T11:00:00Z");
  const { outcomes } = plan(["a@harness.io"], [invite("begun", "a@harness.io")], [], [begun, NEXT]);
  assert.deepEqual(outcomes.get("a@harness.io"), { kind: "waiting", occurrenceId: "begun" });
});

test("an administrator's mark overrides Zoom either way", () => {
  const attended = plan(["a@harness.io"], [invite("past", "a@harness.io", "missed")], [["a@harness.io", true]]);
  assert.deepEqual(attended.outcomes.get("a@harness.io"), { kind: "attended" });

  const begun = occ("begun", "2026-10-20T11:00:00Z");
  const missed = plan(["a@harness.io"], [invite("begun", "a@harness.io")], [["a@harness.io", false]], [begun, NEXT]);
  assert.deepEqual(missed.outcomes.get("a@harness.io"), { kind: "invite", occurrenceId: "next", afterMiss: true });

  const overZoom = plan(["a@harness.io"], [invite("past", "a@harness.io", "attended")], [["a@harness.io", false]]);
  assert.deepEqual(overZoom.outcomes.get("a@harness.io"), { kind: "invite", occurrenceId: "next", afterMiss: true });
});

test("someone the meeting is no longer for is taken off what is still to come, not what has happened", () => {
  const { outcomes, remove } = plan([], [invite("past", "gone@harness.io"), invite("next", "gone@harness.io")]);
  assert.equal(outcomes.size, 0);
  assert.deepEqual(
    remove.map((r) => r.occurrenceId),
    ["next"],
  );
});

test("an administrator's invite is not a member's", () => {
  const { outcomes } = plan(["a@harness.io"], [{ ...invite("later", "a@harness.io"), role: "administrator" }]);
  assert.deepEqual(outcomes.get("a@harness.io"), { kind: "invite", occurrenceId: "next", afterMiss: false });
});

test("emails are compared lowercased", () => {
  const { outcomes } = plan(["A@Harness.io"], [invite("later", "a@harness.io")]);
  assert.deepEqual(outcomes.get("a@harness.io"), { kind: "invited", occurrenceId: "later" });
});

/* ------------------------------------------------------------------ */
/* Administrators, Zoom and the Current tab                            */
/* ------------------------------------------------------------------ */

test("a window with a first day offers nothing before it", () => {
  const windows = new Map([["a@harness.io", { notBefore: "2026-11-01", cutoff: "9999-12-31" }]]);
  const { outcomes, invite: added } = planMeeting({
    audience: ["a@harness.io"],
    occurrences: ALL,
    invites: [],
    marks: new Map(),
    now: NOW,
    cutoff: CUTOFF,
    windows,
  });
  assert.deepEqual(outcomes.get("a@harness.io"), { kind: "invite", occurrenceId: "after", afterMiss: false });
  assert.deepEqual(added, [{ email: "a@harness.io", occurrenceId: "after", afterMiss: false }]);
});

const allOf = (invites: PlanInvite[], marks: [string, boolean][] = [], occurrences = ALL) =>
  planMeeting({ audience: ["a@harness.io"], occurrences, invites, marks: new Map(marks), now: NOW, cutoff: CUTOFF, allOccurrences: true });

test("all meetings invites them to every occurrence left in their window", () => {
  const { outcomes, invite: added, remove } = allOf([]);
  assert.deepEqual(outcomes.get("a@harness.io"), { kind: "invite", occurrenceId: "next", afterMiss: false });
  assert.deepEqual(
    added.map((a) => a.occurrenceId),
    ["next", "later"],
  );
  assert.deepEqual(remove, []);
});

test("all meetings has them finished, not short of one, with none left in their window", () => {
  const { outcomes, invite: added } = allOf([], [], []);
  assert.deepEqual(outcomes.get("a@harness.io"), { kind: "finished" });
  assert.deepEqual(added, []);
});

test("all meetings adds only what they do not hold, and leaves what they do", () => {
  const { outcomes, invite: added, remove } = allOf([invite("next", "a@harness.io")]);
  assert.deepEqual(outcomes.get("a@harness.io"), { kind: "invited", occurrenceId: "next" });
  assert.deepEqual(
    added.map((a) => a.occurrenceId),
    ["later"],
  );
  assert.deepEqual(remove, []);
});

test("all meetings keeps inviting after a miss, and stops once they attend", () => {
  const missed = allOf([invite("past", "a@harness.io", "missed")]);
  assert.deepEqual(
    missed.invite.map((a) => [a.occurrenceId, a.afterMiss]),
    [
      ["next", true],
      ["later", true],
    ],
  );
  const attended = allOf([invite("past", "a@harness.io", "attended"), invite("next", "a@harness.io"), invite("later", "a@harness.io")]);
  assert.deepEqual(attended.outcomes.get("a@harness.io"), { kind: "attended" });
  assert.deepEqual(attended.invite, []);
  assert.deepEqual(attended.remove.map((r) => r.occurrenceId).sort(), ["later", "next"]);
});

test("all meetings takes them off an occurrence outside their window", () => {
  const { remove } = allOf([invite("next", "a@harness.io"), invite("after", "a@harness.io")]);
  assert.deepEqual(
    remove.map((r) => r.occurrenceId),
    ["after"],
  );
});

test("all meetings changes nothing for a decline: they hold the later ones already", () => {
  const { outcomes, invite: added, remove } = allOf([declined("next", "a@harness.io"), invite("later", "a@harness.io")]);
  assert.deepEqual(outcomes.get("a@harness.io"), { kind: "invited", occurrenceId: "next" });
  assert.deepEqual(added, []);
  assert.deepEqual(remove, []);
});

test("one meeting at a time takes them off the extra invites all meetings gave", () => {
  const { outcomes, invite: added, remove } = plan(["a@harness.io"], [invite("next", "a@harness.io"), invite("later", "a@harness.io")]);
  assert.deepEqual(outcomes.get("a@harness.io"), { kind: "invited", occurrenceId: "next" });
  assert.deepEqual(added, []);
  assert.deepEqual(
    remove.map((r) => r.occurrenceId),
    ["later"],
  );
});

test("facilitators go on each occurrence a member is on, and none other", () => {
  const admins = facilitatorsFor(["next", "later"], new Map([["next", new Set(["a@harness.io", "admin.two@harness.io"])]]), [
    "Admin.One@harness.io",
    "admin.two@harness.io",
    "admin.one@harness.io",
  ]);
  assert.deepEqual(admins.get("next"), ["admin.one@harness.io"]);
  assert.deepEqual(admins.get("later"), []);
});

test("the Zoom meeting is read from the first join link found", () => {
  assert.equal(zoomMeetingIdIn(null, "Join: https://harness-io.zoom.us/j/91234567890?pwd=abc"), "91234567890");
  assert.equal(zoomMeetingIdIn("https://zoom.us/my/123456789", "https://zoom.us/j/99999999999"), "123456789");
  assert.equal(zoomMeetingIdIn("https://meet.google.com/abc-defg-hij", undefined), null);
});

const NEW_MEETING = { url: "https://harness-io.zoom.us/j/94345958761?pwd=new", id: 94345958761, passcode: "054262" };

test("the add-on's invite block is replaced whole, and the agenda around it is kept", () => {
  const rewrite = rewriteZoomLink(
    {
      location: "https://harness-io.zoom.us/j/93816625886?pwd=old",
      description:
        "<p>Agenda: certification</p><p><br>──────────<br><br>Join: https://harness-io.zoom.us/j/93816625886?pwd=old<br>Meeting ID: 938 1662 5886<br>Password: 742141<br>──────────</p>",
      conferenceData: { entryPoints: [{ uri: "https://harness-io.zoom.us/j/93816625886?pwd=old" }] },
    },
    NEW_MEETING,
  );
  assert.equal(rewrite.location, NEW_MEETING.url);
  assert.equal(rewrite.clearConference, true);
  assert.match(
    rewrite.description,
    /^<p>Agenda: certification<\/p><p>Join Zoom: <a href="https:\/\/harness-io\.zoom\.us\/j\/94345958761\?pwd=new">/,
  );
  assert.match(rewrite.description, /Meeting ID: 94345958761<br>Passcode: 054262<\/p>$/);
  assert.doesNotMatch(rewrite.description, /93816625886|742141|──/);
});

test("a bare link in the text is swapped for the new one, and plain text stays plain", () => {
  const rewrite = rewriteZoomLink({ description: "Certification prep\nJoin: https://zoom.us/j/93816625886" }, NEW_MEETING);
  assert.equal(rewrite.location, undefined);
  assert.equal(rewrite.clearConference, false);
  assert.equal(
    rewrite.description,
    `Certification prep\nJoin:\n\nJoin Zoom: ${NEW_MEETING.url}\nMeeting ID: 94345958761\nPasscode: 054262`,
  );
});

test("a physical location is left alone, and an event whose link is only the add-on's still gets the new details", () => {
  const rewrite = rewriteZoomLink(
    { location: "Boston office", description: "", conferenceData: { entryPoints: [{ uri: "https://zoom.us/j/93816625886" }] } },
    { ...NEW_MEETING, passcode: null },
  );
  assert.equal(rewrite.location, undefined);
  assert.equal(rewrite.clearConference, true);
  assert.equal(rewrite.description, `Join Zoom: ${NEW_MEETING.url}\nMeeting ID: 94345958761`);
});

test("Zoom's participants match by email, else by full name", () => {
  const joined = joinedFrom(
    [{ name: "Someone Else", user_email: "A@harness.io" }, { name: "  ben   ENG " }, { name: "" }],
    [
      { email: "a@harness.io", fullName: "Ana Sales" },
      { email: "ben@harness.io", fullName: "Ben Eng" },
      { email: "cy@harness.io", fullName: "" },
      { email: "di@harness.io", fullName: "Di Eng" },
    ],
  );
  assert.deepEqual([...joined].sort(), ["a@harness.io", "ben@harness.io"]);
});

test("the Current tab's mark", () => {
  assert.equal(meetingMark({ attended: true, response: null, invited: false, anyLeft: false }), "attended");
  assert.equal(meetingMark({ attended: false, response: "accepted", invited: true, anyLeft: true }), "accepted");
  assert.equal(meetingMark({ attended: false, response: "needsAction", invited: true, anyLeft: false }), "pending");
  assert.equal(meetingMark({ attended: false, response: null, invited: false, anyLeft: true }), "uninvited");
  assert.equal(meetingMark({ attended: false, response: null, invited: false, anyLeft: false }), "none_left");
  assert.equal(meetingMark({ attended: false, response: null, invited: false, anyLeft: false, allOccurrences: true }), "finished");
  assert.equal(meetingMark({ attended: false, response: null, invited: false, anyLeft: true, allOccurrences: true }), "uninvited");
  assert.equal(
    meetingMark({ attended: true, response: null, invited: true, anyLeft: true, leaving: true }),
    "leaving",
    "over what they did",
  );
  assert.equal(meetingMark({ attended: false, response: "accepted", invited: true, anyLeft: true, leaving: true }), "leaving");
});

const JULY = new Date("2026-07-15T12:00:00Z");
const JANUARY = new Date("2026-01-15T12:00:00Z");

test("a time zone is a whole-hour UTC offset, half hours rounding east", () => {
  assert.equal(offsetHour("America/Chicago", JULY), -5);
  assert.equal(offsetHour("America/Chicago", JANUARY), -6);
  assert.equal(offsetHour("Asia/Kolkata", JULY), 6);
  assert.equal(offsetHour("America/St_Johns", JULY), -2);
  assert.equal(offsetHour("UTC", JULY), 0);
});

test("a time zone range leaves out anyone outside it, or with no zone", () => {
  const range = { timezoneFrom: -8, timezoneTo: -5 };
  assert.ok(hasTimezoneRange(range));
  assert.equal(inTimezoneRange("America/Los_Angeles", range, JULY), true);
  assert.equal(inTimezoneRange("America/Chicago", range, JULY), true);
  assert.equal(inTimezoneRange("America/New_York", range, JULY), false);
  assert.equal(inTimezoneRange("Europe/London", range, JULY), false);
  assert.equal(inTimezoneRange(null, range, JULY), false);
  assert.equal(inTimezoneRange("not a zone", range, JULY), false);
  // No range: everyone, zone or not.
  // A first after the second runs east through the date line: +9 to -6.
  const wrapped = { timezoneFrom: 9, timezoneTo: -6 };
  assert.equal(inTimezoneRange("Asia/Tokyo", wrapped, JULY), true);
  assert.equal(inTimezoneRange("Pacific/Auckland", wrapped, JULY), true);
  assert.equal(inTimezoneRange("America/Denver", wrapped, JULY), true);
  assert.equal(inTimezoneRange("America/Chicago", wrapped, JULY), false);
  assert.equal(inTimezoneRange("America/New_York", wrapped, JULY), false);
  assert.equal(inTimezoneRange("Europe/London", wrapped, JULY), false);
  assert.equal(inTimezoneRange(null, { timezoneFrom: null, timezoneTo: null }, JULY), true);
  assert.equal(hasTimezoneRange({}), false);
});

test("the time zone range narrows a meeting's audience", () => {
  const cohort: Member[] = [
    { email: "a@harness.io", stage: "bootcamp", track: "sales", timezone: "America/Los_Angeles" },
    { email: "b@harness.io", stage: "bootcamp", track: "sales", timezone: "Europe/London" },
    { email: "c@harness.io", stage: "bootcamp", track: "sales", timezone: null },
    { email: "d@harness.io", stage: "bootcamp", track: "engineer", timezone: "America/Los_Angeles" },
  ];
  const meeting = { stage: "bootcamp", track: "sales", timezoneFrom: -8, timezoneTo: -7 } as const;
  assert.deepEqual(audienceOf(meeting, cohort, JULY), ["a@harness.io"]);
  assert.deepEqual(audienceOf({ ...meeting, timezoneFrom: null, timezoneTo: null }, cohort, JULY), [
    "a@harness.io",
    "b@harness.io",
    "c@harness.io",
  ]);
});

test("a time zone range reads as a person would say it", () => {
  assert.equal(timezoneRangeLabel(-8, -5), "UTC-8 to UTC-5");
  assert.equal(timezoneRangeLabel(1, 1), "UTC+1");
  assert.equal(timezoneRangeLabel(9, -6), "UTC+9 to UTC-6");
  assert.equal(timezoneRangeLabel(0, 3), "UTC+0 to UTC+3");
});

test("an occurrence falls in a window from its first day up to, not on, the cutoff", () => {
  assert.equal(inWindow("2026-11-01", { notBefore: null, cutoff: "2026-11-09" }), true);
  assert.equal(inWindow("2026-11-09", { notBefore: null, cutoff: "2026-11-09" }), false);
  assert.equal(inWindow("2026-11-12", { notBefore: "2026-11-13", cutoff: "9999-12-31" }), false);
  assert.equal(inWindow("2026-11-13", { notBefore: "2026-11-13", cutoff: "9999-12-31" }), true);
});

const at = (iso: string, hours = 1) => [new Date(iso), new Date(Date.parse(iso) + hours * 60 * 60_000)] as const;

test("a meeting inside 9 to 5 where someone is is not out of hours, to the minute", () => {
  // 15:00Z is 10:00 in Chicago in November (UTC-6).
  assert.equal(outsideWorkingHours("America/Chicago", ...at("2026-11-10T15:00:00Z")), false);
  // 9:00 to 17:00 exactly, in New York (UTC-5).
  assert.equal(outsideWorkingHours("America/New_York", ...at("2026-11-10T14:00:00Z", 8)), false);
});

test("a meeting that starts before 9, ends after 5 or runs past midnight is out of hours", () => {
  // 7:00 to 8:00 in Chicago.
  assert.equal(outsideWorkingHours("America/Chicago", ...at("2026-11-10T13:00:00Z")), true);
  // 16:30 to 17:30 in London.
  assert.equal(outsideWorkingHours("Europe/London", ...at("2026-11-10T16:30:00Z")), true);
  // 23:30 to 00:30 in Kolkata (UTC+5:30).
  assert.equal(outsideWorkingHours("Asia/Kolkata", ...at("2026-11-10T18:00:00Z")), true);
});

test("working hours follow daylight saving", () => {
  // 13:00Z is 9:00 in New York in summer (UTC-4) and 8:00 in winter (UTC-5).
  assert.equal(outsideWorkingHours("America/New_York", ...at("2026-07-14T13:00:00Z")), false);
  assert.equal(outsideWorkingHours("America/New_York", ...at("2026-12-15T13:00:00Z")), true);
});

test("no time zone, or one the runtime does not know, says nothing", () => {
  assert.equal(outsideWorkingHours(null, ...at("2026-11-10T03:00:00Z")), null);
  assert.equal(outsideWorkingHours("Mars/Olympus_Mons", ...at("2026-11-10T03:00:00Z")), null);
});
