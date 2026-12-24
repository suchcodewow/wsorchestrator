/**
 * Every paged table's sorts and default order, in one pure module: the server
 * code that queries a table, the page that reads its URL, and the API
 * reference that documents its route all need the same list, and the
 * reference cannot import server code. See `src/lib/paging.ts`.
 */

import type { ListSpec } from "@/lib/paging";

function spec<const S extends string>(sorts: readonly [S, ...S[]], dir: "asc" | "desc" = "asc"): ListSpec<S> {
  return { sorts, sort: sorts[0], dir };
}

export const AUDIT_LIST = spec(["at", "actor", "action", "target", "outcome"], "desc");
export type AuditSort = (typeof AUDIT_LIST.sorts)[number];

export const EMPLOYEE_LIST = spec([
  "fullName",
  "email",
  "title",
  "department",
  "site",
  "reportsToName",
  "startDate",
  "activeEffectiveDate",
]);
export type EmployeeSort = (typeof EMPLOYEE_LIST.sorts)[number];

export const USER_LIST = spec(["user", "workshopRole", "trainingRole", "assessmentsRole", "eventsRole", "platform"]);
export type UserSort = (typeof USER_LIST.sorts)[number];

export const IRIS_PARTICIPANT_LIST = spec(["person", "added", "track", "completed", "finishedAt"]);
export type IrisParticipantSort = (typeof IRIS_PARTICIPANT_LIST.sorts)[number];

export const IRIS_RECORD_LIST = spec(["person", "added", "track", "completed", "finishedAt"]);
export type IrisRecordSort = (typeof IRIS_RECORD_LIST.sorts)[number];

export const IRIS_REMINDER_RUN_LIST = spec(["startedAt", "status"], "desc");
export type IrisReminderRunSort = (typeof IRIS_REMINDER_RUN_LIST.sorts)[number];

export const IRIS_REMINDER_MESSAGE_LIST = spec(["at", "person", "outcome"]);
export type IrisReminderMessageSort = (typeof IRIS_REMINDER_MESSAGE_LIST.sorts)[number];

export const IRIS_FEEDBACK_LIST = spec(["createdAt", "user", "subject", "rating"], "desc");
export type IrisFeedbackSort = (typeof IRIS_FEEDBACK_LIST.sorts)[number];

/** Diagnostic Settings → Grades: typed answers Claude was unsure of, the oldest first so none waits long. */
export const IRIS_GRADE_LIST = spec(["gradedAt", "user", "subject"], "asc");
export type IrisGradeSort = (typeof IRIS_GRADE_LIST.sorts)[number];

export const TITLE_LIST = spec(["title", "addedBy", "createdAt"]);
export type TitleSort = (typeof TITLE_LIST.sorts)[number];

export const SLACK_CONTACT_LIST = spec(["fullName", "email", "addedBy", "createdAt"]);
export type SlackContactSort = (typeof SLACK_CONTACT_LIST.sorts)[number];

export const MEETING_SELECTION_LIST = spec(["name", "stage", "track", "createdAt"]);
export type MeetingSelectionSort = (typeof MEETING_SELECTION_LIST.sorts)[number];

export const MEETING_SYNC_LIST = spec(["startedAt", "triggeredBy", "status"], "desc");
export type MeetingSyncSort = (typeof MEETING_SYNC_LIST.sorts)[number];

export const MEETING_SYNC_CHANGE_LIST = spec(["at", "meetingName", "action", "email"]);
export type MeetingSyncChangeSort = (typeof MEETING_SYNC_CHANGE_LIST.sorts)[number];

export const CHANNEL_CONTACT_LIST = spec(["fullName", "email", "addedBy", "createdAt"]);
export type ChannelContactSort = (typeof CHANNEL_CONTACT_LIST.sorts)[number];

export const SLACK_SYNC_LIST = spec(["startedAt", "triggeredBy", "status"], "desc");
export type SlackSyncSort = (typeof SLACK_SYNC_LIST.sorts)[number];

/** An event's Meetings tab: each sync and preview, newest first. */
export const EVENT_MEETING_RUN_LIST = spec(["startedAt", "triggeredBy", "status"], "desc");
export type EventMeetingRunSort = (typeof EVENT_MEETING_RUN_LIST.sorts)[number];

/** One Meetings run's changes, in the order they happened. */
export const EVENT_MEETING_CHANGE_LIST = spec(["at", "trackName", "action", "email"]);
export type EventMeetingChangeSort = (typeof EVENT_MEETING_CHANGE_LIST.sorts)[number];

/** The active bootcamp's Meetings tab: each sync and preview, newest first. */
export const BOOTCAMP_MEETING_RUN_LIST = spec(["startedAt", "triggeredBy", "status"], "desc");
export type BootcampMeetingRunSort = (typeof BOOTCAMP_MEETING_RUN_LIST.sorts)[number];

/** One bootcamp Meetings run's changes, in the order they happened. */
export const BOOTCAMP_MEETING_CHANGE_LIST = spec(["at", "className", "action", "email"]);
export type BootcampMeetingChangeSort = (typeof BOOTCAMP_MEETING_CHANGE_LIST.sorts)[number];

export const SLACK_SYNC_CHANGE_LIST = spec(["at", "channelName", "action", "email"]);
export type SlackSyncChangeSort = (typeof SLACK_SYNC_CHANGE_LIST.sorts)[number];

/** Reporting Settings → Feedback Management: each release message sent, or previewed, newest first. */
export const RELEASE_NOTICE_LIST = spec(["startedAt", "triggeredBy", "stage", "status"], "desc");
export type ReleaseNoticeSort = (typeof RELEASE_NOTICE_LIST.sorts)[number];

/** One release message run's recipients, in the order they were messaged. */
export const RELEASE_NOTICE_MESSAGE_LIST = spec(["at", "action", "email"]);
export type ReleaseNoticeMessageSort = (typeof RELEASE_NOTICE_MESSAGE_LIST.sorts)[number];

/** Reporting → Live Sessions narrowed to people still in the employee list, or to those not. */
export const HISTORY_STATUSES = ["active", "inactive"] as const;
export type HistoryStatus = (typeof HISTORY_STATUSES)[number];

export function isHistoryStatus(value: unknown): value is HistoryStatus {
  return HISTORY_STATUSES.includes(value as HistoryStatus);
}

/**
 * Reporting → Live Sessions narrowed to the latest released bootcamp's
 * graduates, which is where it opens, or for an Assessments Viewer to the
 * class still being judged; `all` is everyone with a record.
 */
export const LIVE_SESSIONS_SHOWS = ["graduates", "class", "all"] as const;
export type LiveSessionsShow = (typeof LIVE_SESSIONS_SHOWS)[number];

export function isLiveSessionsShow(value: unknown): value is LiveSessionsShow {
  return LIVE_SESSIONS_SHOWS.includes(value as LiveSessionsShow);
}

/** Reporting → Live Sessions narrowed to one assessed track. */
export const TRACK_FILTERS = ["sales", "engineer"] as const;
export type TrackFilter = (typeof TRACK_FILTERS)[number];

export function isTrackFilter(value: unknown): value is TrackFilter {
  return TRACK_FILTERS.includes(value as TrackFilter);
}

/** Reporting → Live Sessions: everyone with a released BTC or INT the caller may see, newest first. */
export const BOOTCAMP_RECORD_LIST = spec(
  ["date", "fullName", "level", "bootcampScore", "intermediateScore", "participation", "rank"],
  "desc",
);
export type BootcampRecordSort = (typeof BOOTCAMP_RECORD_LIST.sorts)[number];

/** Reporting → Live Sessions' current cohort, above the history; its sort and page are prefixed `cohort`. */
export const BOOTCAMP_COHORT_LIST = spec(["fullName", "stage", "averageScore", "participation", "rank", "date"]);
export type BootcampCohortSort = (typeof BOOTCAMP_COHORT_LIST.sorts)[number];
export const BOOTCAMP_COHORT_PREFIX = "cohort";

export const ORGANIZATION_LIST = spec([
  "depth",
  "fullName",
  "email",
  "title",
  "department",
  "reportsToName",
  "track",
  "btcDate",
  "btcScore",
  "intDate",
  "intScore",
]);
export type OrganizationSort = (typeof ORGANIZATION_LIST.sorts)[number];

export const CURRENT_COHORT_LIST = spec(["fullName", "email", "title", "track", "btcDate"]);
export type CurrentCohortSort = (typeof CURRENT_COHORT_LIST.sorts)[number];

/** Logistics → Exempt: everyone an administrator exempted from Bootcamp by hand. */
export const EXEMPT_LIST = spec(["fullName", "email", "title", "stage"]);
export type ExemptSort = (typeof EXEMPT_LIST.sorts)[number];

export const PREVIOUS_SESSION_LIST = spec(["date", "bootcamp", "intermediate"], "desc");
export type PreviousSessionSort = (typeof PREVIOUS_SESSION_LIST.sorts)[number];

/** One side of a past session, by name; each side pages on its own, as `bootcamp.page` and `intermediate.page`. */
export const SESSION_ATTENDEE_LIST = spec(["fullName"]);

export const BOOTCAMP_LIST = spec(["startDate", "status", "createdBy"], "desc");
export type BootcampSort = (typeof BOOTCAMP_LIST.sorts)[number];

export const STAFF_LIST = spec(["fullName", "email", "addedBy", "addedAt"]);
export type StaffSort = (typeof STAFF_LIST.sorts)[number];

export const FACILITY_LIST = spec(["name", "rooms", "capacity", "updatedAt"]);
export type FacilitySort = (typeof FACILITY_LIST.sorts)[number];

/** Events, the soonest to come first; one that has run sorts among the rest by its start. */
export const EVENT_LIST = spec(["startDate", "name", "location", "roster"], "desc");
export type EventSort = (typeof EVENT_LIST.sorts)[number];

/** One event's roster, by name. */
export const EVENT_ROSTER_LIST = spec(["name", "email", "role", "attendance", "source", "rsvp", "addedAt", "updatedAt"]);
export type EventRosterSort = (typeof EVENT_ROSTER_LIST.sorts)[number];

/** One event's Custom jobs, by name. */
export const EVENT_CUSTOM_JOBS_LIST = spec(["name", "lastRun", "status"]);
export type EventCustomJobSort = (typeof EVENT_CUSTOM_JOBS_LIST.sorts)[number];

/** One Custom job's runs, the latest first. */
export const EVENT_CUSTOM_RUNS_LIST = spec(["startedAt", "status"], "desc");
export type EventCustomRunSort = (typeof EVENT_CUSTOM_RUNS_LIST.sorts)[number];

/** Each person's latest RSVP to one event, the most recently saved first. */
export const EVENT_RSVP_LIST = spec(["submittedAt", "name", "attending"], "desc");
export type EventRsvpSort = (typeof EVENT_RSVP_LIST.sorts)[number];

/** Event Settings → Rules. */
export const EVENT_RULE_GROUP_LIST = spec(["name", "rules", "events", "updatedAt"]);
export type EventRuleGroupSort = (typeof EVENT_RULE_GROUP_LIST.sorts)[number];

/** Event Settings → RSVP Templates. */
export const EVENT_TEMPLATE_LIST = spec(["name", "questions", "updatedAt"]);
export type EventTemplateSort = (typeof EVENT_TEMPLATE_LIST.sorts)[number];

/** Who a rule group matches now, for its preview. */
export const RULE_MATCH_LIST = spec(["fullName"]);

/** `position` is the order the session dialog offers them in. */
/** Each person's latest answers to one logistics intake form, the most recently saved first. */
export const INTAKE_RESPONSE_LIST = spec(["submittedAt", "name", "email"], "desc");
export type IntakeResponseSort = (typeof INTAKE_RESPONSE_LIST.sorts)[number];

/**
 * Who wrote in "Other" on the dietary checklist, by name: one list for those who
 * marked it Critical and one for those who did not, each paged under its own prefix.
 */
export const WRITE_IN_LIST = spec(["name", "email", "stage"]);
export const CRITICAL_WRITE_IN_PREFIX = "criticalOther";
export const WRITE_IN_PREFIX = "other";
export type WriteInSort = (typeof WRITE_IN_LIST.sorts)[number];

/** Which attendees the Dietary needs page counts: everyone, or just the Bootcamp or Intermediate group. */
export const DIETARY_STAGES = ["all", "bootcamp", "intermediate"] as const;
export type DietaryStage = (typeof DIETARY_STAGES)[number];

/** The stage a Dietary needs URL asks for, from `stage`; everyone for one that asks none or anything else. */
export function dietaryStageOf(value: unknown): DietaryStage {
  const one = Array.isArray(value) ? value[0] : value;
  return DIETARY_STAGES.includes(one as DietaryStage) ? (one as DietaryStage) : "all";
}

/** Who in the current cohort has yet to send either registration form, by name. */
export const UNREGISTERED_LIST = spec(["name", "email", "stage"]);
/** The URL prefix that list sorts and pages under, beside the Dietary needs list on the same page. */
export const UNREGISTERED_PREFIX = "unregistered";
export type UnregisteredSort = (typeof UNREGISTERED_LIST.sorts)[number];

/** Food orders, the soonest to arrive first. */
export const FOOD_ORDER_LIST = spec(["arrivesAt", "vendor", "updatedAt"]);
export type FoodOrderSort = (typeof FOOD_ORDER_LIST.sorts)[number];

/** Training → Presentations, by name. */
export const PRESENTATION_LIST = spec(["name", "slides", "syncedAt"]);
export type PresentationSort = (typeof PRESENTATION_LIST.sorts)[number];

/** Async recordings, a row per take, the newest first. */
export const RECORDING_LIST = spec(["startedAt", "contributor"], "desc");
export type RecordingSort = (typeof RECORDING_LIST.sorts)[number];

/** Smiley and confused ratings on videos, with their comments, the newest first. */
export const VIDEO_FEEDBACK_LIST = spec(["createdAt", "video", "user", "rating", "position"], "desc");
export type VideoFeedbackSort = (typeof VIDEO_FEEDBACK_LIST.sorts)[number];

/** Mimir Settings → Mimir Feedback: each video with feedback, with its counts of ratings. */
export const VIDEO_FEEDBACK_SUMMARY_LIST = spec(["video", "up", "upComments", "down", "downComments"]);
export type VideoFeedbackSummarySort = (typeof VIDEO_FEEDBACK_SUMMARY_LIST.sorts)[number];

/** Coach Canary Settings → Reporting: everyone, with their videos, mastered topics and hands-on experiences. */
export const EXPERIENCE_REPORT_LIST = spec(["user", "videos", "mastered", "developer", "enterpriseDeveloper", "security", "slides"]);
export type ExperienceReportSort = (typeof EXPERIENCE_REPORT_LIST.sorts)[number];

/** Coach Canary Feedback → slide review: each rating of a slide, the newest first. */
export const SLIDE_FEEDBACK_LIST = spec(["createdAt", "theme", "user", "rating"], "desc");
export type SlideFeedbackSort = (typeof SLIDE_FEEDBACK_LIST.sorts)[number];

/** Mimir Studio's decks and videos, the newest first. */
export const MIMIR_STUDIO_JOB_LIST = spec(["createdAt", "kind", "label", "status"], "desc");
export type MimirStudioJobSort = (typeof MIMIR_STUDIO_JOB_LIST.sorts)[number];

/** Mimir Settings → Map Editor: every version of the concept map, the newest first. */
export const MAP_VERSION_LIST = spec(["version", "createdAt"], "desc");
export type MapVersionSort = (typeof MAP_VERSION_LIST.sorts)[number];

/** Each guest judge on each bootcamp they judged, the latest bootcamp first. */
export const GUEST_JUDGE_LIST = spec(["cohort", "name", "sessions"], "desc");
export type GuestJudgeSort = (typeof GUEST_JUDGE_LIST.sorts)[number];

/** Sales and sales engineering leaders in HiBob who have never been a guest judge. */
export const JUDGE_PROSPECT_LIST = spec(["name", "department", "location", "tenure"]);
export type JudgeProspectSort = (typeof JUDGE_PROSPECT_LIST.sorts)[number];

export const SESSION_TYPE_LIST = spec(["position", "name", "kind", "minutes"]);
export type SessionTypeSort = (typeof SESSION_TYPE_LIST.sorts)[number];

export const SESSION_COMMENT_LIST = spec(["createdAt", "author"], "desc");
export type SessionCommentSort = (typeof SESSION_COMMENT_LIST.sorts)[number];

/** The checklist items a person owns, by the date of the day they are for. */
export const MY_CHECKLIST_LIST = spec(["date", "name", "createdBy"]);
export type MyChecklistSort = (typeof MY_CHECKLIST_LIST.sorts)[number];

/** Checklist items narrowed to those still to do, those done, or neither. */
export const CHECKLIST_STATUSES = ["open", "done", "all"] as const;
export type ChecklistStatus = (typeof CHECKLIST_STATUSES)[number];

export function isChecklistStatus(value: unknown): value is ChecklistStatus {
  return CHECKLIST_STATUSES.includes(value as ChecklistStatus);
}

/** The comments that tag a person, newest first. */
export const MY_MENTION_LIST = spec(["createdAt", "author"], "desc");
export type MyMentionSort = (typeof MY_MENTION_LIST.sorts)[number];

export const ASSESSMENT_LIST = spec(["name", "stage", "audience", "active", "updatedAt"]);
export type AssessmentSort = (typeof ASSESSMENT_LIST.sorts)[number];

export const ASSESSMENT_ATTENDEE_LIST = spec(["fullName", "email", "title", "track", "averageScore"]);
export type AssessmentAttendeeSort = (typeof ASSESSMENT_ATTENDEE_LIST.sorts)[number];

export const HIBOB_SYNC_LIST = spec(["startedAt", "triggeredBy", "status"], "desc");
export type HibobSyncSort = (typeof HIBOB_SYNC_LIST.sorts)[number];

export const WORKDAY_SYNC_LIST = spec(["startedAt", "triggeredBy", "status"], "desc");
export type WorkdaySyncSort = (typeof WORKDAY_SYNC_LIST.sorts)[number];

export const WORKDAY_EMPLOYEE_LIST = spec([
  "fullName",
  "email",
  "title",
  "department",
  "location",
  "managerEmail",
  "workerType",
  "startDate",
  "activeEffectiveDate",
]);
export type WorkdayEmployeeSort = (typeof WORKDAY_EMPLOYEE_LIST.sorts)[number];

export const DOMAIN_LIST = spec(["domain", "note", "addedBy"]);
export type DomainSort = (typeof DOMAIN_LIST.sorts)[number];

export const FRAME_DOMAIN_LIST = spec(["domain", "note", "addedBy"]);
export type FrameDomainSort = (typeof FRAME_DOMAIN_LIST.sorts)[number];
/** It shares the Allowed Domains tab with DOMAIN_LIST, so its sort and page are prefixed. */
export const FRAME_DOMAIN_PREFIX = "frame";

export const VAL_CHANNEL_LIST = spec(["name", "note", "addedBy"]);
export type ValChannelSort = (typeof VAL_CHANNEL_LIST.sorts)[number];

export const REPO_LIST = spec(["identifier", "providerRepo", "scope", "addedBy"]);
export type RepoSort = (typeof REPO_LIST.sorts)[number];

export const ORG_SECRET_LIST = spec(["identifier", "kind", "updatedAt", "updatedBy"]);
export type OrgSecretSort = (typeof ORG_SECRET_LIST.sorts)[number];

/** Feature flag groups, on Orchestrator Settings and My settings → Flags. */
export const FLAG_GROUP_LIST = spec(["name", "flags", "updatedAt", "updatedBy"]);
export type FlagGroupSort = (typeof FLAG_GROUP_LIST.sorts)[number];

/** Contribute → Capture Content: the caller's captured workshops, the most recently updated first. */
export const CAPTURE_LIST = spec(["updatedAt", "workshopName"], "desc");
export type CaptureSort = (typeof CAPTURE_LIST.sorts)[number];

/** One tab of a capture: its changes for one source, in the order the runner placed them. */
export const CAPTURE_CHANGE_LIST = spec(["position", "title", "changeType"]);
export type CaptureChangeSort = (typeof CAPTURE_CHANGE_LIST.sorts)[number];

/** Contribute → My Content: the captures holding a kept change, the newest first, so a card stays put while it is renamed or switched. */
export const MY_CONTENT_LIST = spec(["createdAt", "name"], "desc");
export type MyContentSort = (typeof MY_CONTENT_LIST.sorts)[number];

/** Contribute Settings → Recommendations: every change recommended for official content, the newest first. */
export const RECOMMENDATION_LIST = spec(["choiceAt", "title", "source", "workshop", "recommendedBy"], "desc");
export type RecommendationSort = (typeof RECOMMENDATION_LIST.sorts)[number];

/** Survey Results: each daily survey with a response, newest bootcamp first. */
export const SURVEY_RESULT_LIST = spec(["date", "average", "responses"], "desc");
export type SurveyResultSort = (typeof SURVEY_RESULT_LIST.sorts)[number];

/** One daily survey's responses, most recently answered first. */
export const SURVEY_RESPONSE_LIST = spec(["submittedAt", "fullName", "dayRating"], "desc");
export type SurveyResponseSort = (typeof SURVEY_RESPONSE_LIST.sorts)[number];
