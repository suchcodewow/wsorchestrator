/** The navigation sections, and which of them a user's access may see. */

import {
  Bird,
  CalendarClock,
  CalendarCog,
  CalendarDays,
  ChartColumn,
  ClipboardCheck,
  ClipboardList,
  Cloud,
  DatabaseBackup,
  Dices,
  Eye,
  FlaskConical,
  Gamepad2,
  House,
  Inbox,
  Layers,
  LibraryBig,
  Lightbulb,
  ListFilter,
  Luggage,
  MessageSquareShare,
  PackagePlus,
  Presentation,
  ScrollText,
  Settings,
  SlidersHorizontal,
  TestTubes,
  Ticket,
  UserCog,
  UsersRound,
  Video,
  type LucideIcon,
} from "lucide-react";
import {
  canAuditProjects,
  canManageBackups,
  canManageBootcampRecords,
  canManageEvalsSettings,
  canManageMimir,
  canManageWorkshopSettings,
  canManageSignInDomains,
  canManageTrainingSettings,
  canManageUsers,
  canSeeReporting,
  canSeeEvals,
  canSeeScheduler,
  canManageIris,
  canSeeIris,
  canUseWorkshops,
  canUseEvents,
  canManageEventSettings,
  canUseMimir,
  canUseTraining,
  canViewAuditTrail,
  type Access,
} from "@/lib/roles";

export type NavItem = {
  href: string;
  label: string;
  Icon: LucideIcon;
  /** One line on what it is for, on its card on the Welcome page. */
  description: string;
  also?: string[];
  /** Its page has a row of tabs, each of which can be starred itself, so the entry cannot be. */
  hasTabs?: boolean;
  /**
   * The href of the entry that configures this one: for someone who can see it, the sidebar swaps this icon for a gear on hover that goes there.
   * Whoever can see that settings entry must see this one too, and be able to open its page: a page that vanishes while its settings stay is confusing.
   * `test/unit/nav.test.ts` holds every entry to it.
   */
  settings?: string;
  visible?: (access: Access) => boolean;
};

/**
 * One area of the app, or the account and platform pages around them. Within
 * an area the entries run from what everyone in it uses, through what its
 * managers use, to its administration.
 */
export type NavSection = {
  heading: string;
  items: NavItem[];
  /** Who may write the tours of its pages, unless an entry's settings page says otherwise; a platform administrator when unset. */
  tourEditor?: (access: Access) => boolean;
};

/** The Welcome page: first in the sidebar, for everyone. */
export const WELCOME_HREF = "/welcome";

export const NAV_SECTIONS: NavSection[] = [
  {
    heading: "Home",
    items: [{ href: WELCOME_HREF, label: "Welcome", Icon: House, description: "Everything you can reach, in one place." }],
  },
  {
    heading: "Workshops",
    tourEditor: canManageWorkshopSettings,
    items: [
      {
        href: "/labs",
        label: "Workshop Guides",
        Icon: Layers,
        description: "The lab guides attendees follow at a workshop.",
        visible: canUseWorkshops,
      },
      {
        href: "/workshops",
        settings: "/workshop-settings",
        label: "Orchestrator",
        Icon: CalendarDays,
        description: "Schedule a workshop and build its accounts, Harness org and cloud.",
        also: ["/runs"],
        visible: canUseWorkshops,
      },
      {
        href: "/contribute",
        settings: "/contribute-settings",
        hasTabs: true,
        label: "Contribute",
        Icon: PackagePlus,
        description: "Capture what you built in a live workshop, recommend it for official content, or keep it as your own.",
        visible: canUseWorkshops,
      },
      {
        href: "/cloud-status",
        label: "Cloud Status",
        Icon: Cloud,
        description: "What each cloud holds now, and anything left behind.",
        visible: canAuditProjects,
      },
      {
        href: "/workshop-settings",
        hasTabs: true,
        label: "Orchestrator Settings",
        Icon: SlidersHorizontal,
        description: "Org secrets, templates, repositories and feature flags for every workshop.",
        visible: canManageWorkshopSettings,
      },
      {
        href: "/contribute-settings",
        hasTabs: true,
        label: "Contribute Settings",
        Icon: Lightbulb,
        description: "Every change recommended for official content, and who recommended it.",
        visible: canManageWorkshopSettings,
      },
    ],
  },
  {
    heading: "Events",
    tourEditor: canManageEventSettings,
    items: [
      {
        href: "/events",
        settings: "/event-settings",
        label: "Events",
        Icon: Ticket,
        description: "Each event's tracks, schedule, roster and RSVPs.",
        visible: canUseEvents,
      },
      {
        href: "/event-settings",
        hasTabs: true,
        label: "Event Settings",
        Icon: ListFilter,
        description: "RSVP templates, and the rules that decide who attends.",
        visible: canManageEventSettings,
      },
    ],
  },
  {
    heading: "Training",
    tourEditor: canManageTrainingSettings,
    items: [
      {
        href: "/scheduler",
        settings: "/scheduler-settings",
        label: "Scheduler",
        Icon: CalendarClock,
        description: "Bootcamp schedules, sessions, Additional Staff and day checklists; the active bootcamp's cohort and Slack channels.",
        visible: canSeeScheduler,
      },
      {
        href: "/scheduler-settings",
        hasTabs: true,
        label: "Scheduler settings",
        Icon: CalendarCog,
        description: "Facilities, rooms and session types.",
        visible: canManageTrainingSettings,
      },
      {
        href: "/logistics",
        settings: "/logistics-settings",
        hasTabs: true,
        label: "Logistics",
        Icon: Luggage,
        description: "Guest judges, dietary needs and food orders.",
        visible: canUseTraining,
      },
      {
        href: "/logistics-settings",
        hasTabs: true,
        label: "Logistics settings",
        Icon: ClipboardList,
        description: "The Pre-Bootcamp and Pre-Intermediate forms, and their responses.",
        visible: canManageTrainingSettings,
      },
      {
        href: "/recordings",
        label: "Async Recordings",
        Icon: Video,
        description: "One link anyone in the org can use to record their camera, and their screen, as separate files.",
        visible: canUseTraining,
      },
      {
        href: "/presentations",
        label: "Presentations",
        Icon: Presentation,
        description: "Google Slides decks to present full screen, with speaker notes in a tab of their own.",
        visible: canUseTraining,
      },
      {
        href: "/games",
        settings: "/games-settings",
        hasTabs: true,
        label: "Games",
        Icon: Gamepad2,
        description: "Live review games to run in front of the room, such as Guess Who.",
        visible: canManageTrainingSettings,
      },
      {
        href: "/games-settings",
        hasTabs: true,
        label: "Games settings",
        Icon: Dices,
        description: "Each game's cards and rounds.",
        visible: canManageTrainingSettings,
      },
    ],
  },
  {
    heading: "Assessments",
    tourEditor: canManageEvalsSettings,
    items: [
      {
        href: "/evals",
        settings: "/evals-settings",
        hasTabs: true,
        label: "eVals",
        Icon: FlaskConical,
        description: "Score attendees on bootcamp and intermediate assessments.",
        visible: canSeeEvals,
      },
      {
        href: "/diagnostic",
        settings: "/diagnostic-settings",
        label: "Diagnostic",
        Icon: Eye,
        description: "Adaptive placement tests, for the Diagnostic's Participants.",
        visible: canSeeIris,
      },
      {
        href: "/diagnostic-settings",
        hasTabs: true,
        label: "Diagnostic Settings",
        Icon: ClipboardCheck,
        description: "The Diagnostic's Participants, their Records, its questions and its Slack reminders.",
        visible: canManageIris,
      },
      {
        href: "/evals-settings",
        hasTabs: true,
        label: "eVals settings",
        Icon: TestTubes,
        description: "Google Meetings, assessments and Slack contacts.",
        visible: canManageEvalsSettings,
      },
      {
        href: "/coach-canary",
        settings: "/coach-canary-settings",
        hasTabs: true,
        label: "Coach Canary",
        Icon: Bird,
        description: "Harness's agents and capabilities, with an AI coach.",
        visible: canUseMimir,
      },
      {
        href: "/coach-canary-settings",
        hasTabs: true,
        label: "Coach Canary Settings",
        Icon: LibraryBig,
        description: "The library's content and the coach's settings.",
        visible: canManageMimir,
      },
      {
        href: "/reporting",
        settings: "/reporting-settings",
        hasTabs: true,
        label: "Reporting",
        Icon: ChartColumn,
        description: "Bootcamp records and the Canary Wire.",
        visible: canSeeReporting,
      },
      {
        href: "/reporting-settings",
        hasTabs: true,
        label: "Reporting Settings",
        Icon: MessageSquareShare,
        description: "Releasing each class's feedback to managers, and the Canary Wire.",
        visible: canManageBootcampRecords,
      },
    ],
  },
  {
    heading: "Account",
    items: [
      {
        href: "/inbox",
        label: "My inbox",
        Icon: Inbox,
        description: "What you still have to do, checklist items you own, and everywhere you're tagged.",
      },
      { href: "/me", hasTabs: true, label: "My settings", Icon: UserCog, description: "Your theme, API tokens, and a check of your PC." },
    ],
  },
  {
    heading: "Administration",
    items: [
      {
        href: "/users",
        label: "Manage users",
        Icon: UsersRound,
        description: "Everyone's roles, and invitations.",
        visible: canManageUsers,
      },
      {
        href: "/backups",
        label: "Backups",
        Icon: DatabaseBackup,
        description: "Back up and restore the database.",
        visible: canManageBackups,
      },
      {
        href: "/admin-settings",
        hasTabs: true,
        label: "Admin Settings",
        Icon: Settings,
        description:
          "Who may sign in, which sites may frame the app, the connected Google, Zoom and Slack accounts, and where the employee list comes from.",
        visible: canManageSignInDomains,
      },
      {
        href: "/audit",
        label: "Audit Trail",
        Icon: ScrollText,
        description: "Every change anyone has made.",
        visible: canViewAuditTrail,
      },
    ],
  },
];

/** Pages an administrator may not hide: the way back to Enabled Pages itself, and the account pages everyone needs. */
export const UNHIDEABLE_HREFS: readonly string[] = [WELCOME_HREF, "/inbox", "/me", "/admin-settings"];

/**
 * The entries Enabled Pages lists, grouped by section: every entry but the
 * unhideable ones and the settings pages that hang off another entry's gear,
 * which are hidden with the entry they configure.
 */
export function hideableSections(): NavSection[] {
  const gears = new Set(NAV_SECTIONS.flatMap((section) => section.items.flatMap((item) => (item.settings ? [item.settings] : []))));
  return NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) => !UNHIDEABLE_HREFS.includes(item.href) && !gears.has(item.href)),
  })).filter((section) => section.items.length > 0);
}

/**
 * The sections `access` may see, each holding only the entries it may see and
 * that no administrator has hidden (`hidden`: hrefs; hiding an entry hides the
 * settings page its gear leads to as well).
 */
export function visibleSections(access: Access, hidden: ReadonlySet<string> = new Set()): NavSection[] {
  const gone = new Set<string>();
  for (const section of NAV_SECTIONS) {
    for (const item of section.items) {
      if (hidden.has(item.href) && !UNHIDEABLE_HREFS.includes(item.href)) {
        gone.add(item.href);
        if (item.settings) gone.add(item.settings);
      }
    }
  }
  return NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((entry) => !gone.has(entry.href) && (entry.visible?.(access) ?? true)),
  })).filter((section) => section.items.length > 0);
}

export function isNavItemActive(pathname: string, item: NavItem): boolean {
  return [item.href, ...(item.also ?? [])].some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

/** The sidebar entry at `href`, wherever it sits, for the icon a favorite of it shows. */
export function navItemAt(href: string): NavItem | undefined {
  return NAV_SECTIONS.flatMap((section) => section.items).find((item) => item.href === href);
}

/**
 * Whether `access` may add, change or remove the tour of the pages at
 * `path` (a path or a tour pattern). The administrator of a page is whoever
 * can open the settings page its sidebar entry's gear leads to (or, on that
 * settings page, whoever can open it), else the administrator of its area; pages outside every area, and those in none of
 * the sidebar's entries, are a platform administrator's.
 */
export function canEditTour(access: Access, path: string): boolean {
  if (access.platform) return true;
  const matches = NAV_SECTIONS.flatMap((section) =>
    section.items.filter((item) => isNavItemActive(path, item)).map((item) => ({ section, item })),
  );
  // The longest href is the entry the page belongs to: /scheduler-settings, not /scheduler.
  const best = matches.sort((a, b) => b.item.href.length - a.item.href.length)[0];
  if (!best) return false;
  // A settings page some entry's gear leads to is its own administrators'.
  const isSettings = NAV_SECTIONS.some((section) => section.items.some((item) => item.settings === best.item.href));
  const settings = isSettings ? best.item : best.item.settings ? navItemAt(best.item.settings) : undefined;
  const editor = settings?.visible ?? best.section.tourEditor;
  return editor?.(access) ?? false;
}
