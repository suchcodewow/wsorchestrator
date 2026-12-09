/** One thing someone has yet to do, as My inbox and `GET /api/me/todos` list it. */
export type InboxTodo = {
  kind: "rsvp" | "leader-choice" | "registration" | "survey" | "superlatives" | "diagnostic";
  /** The event, form or survey it is about. */
  id: string;
  title: string;
  /** What is asked, or how much is left. */
  detail: string;
  /** Where to do it. */
  href: string;
  /** The day it is for, `YYYY-MM-DD`: an event's start. Null when it has no date. */
  due: string | null;
};

export const TODO_KIND_LABELS: Record<InboxTodo["kind"], string> = {
  rsvp: "RSVP",
  "leader-choice": "Leader Choice",
  registration: "Registration",
  survey: "Survey",
  superlatives: "Superlatives",
  diagnostic: "Diagnostic",
};
