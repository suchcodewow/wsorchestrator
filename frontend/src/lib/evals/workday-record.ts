/**
 * Turns one row of Workday's Sales Bootcamp report (`INT_Sales_Bootcamp`,
 * `?format=json`, under `Report_Entry`) into a row to store.
 *
 * Workday leaves out any column that is empty for a worker, so every field is
 * read with a default. Its JSON keys differ from the report's column names
 * (`Email - Work` is `Email_-_Work`, `Business Title` is `businessTitle`); the
 * keys below are the ones the report was confirmed to send.
 */

export type WorkdayEmployeeRow = {
  email: string;
  fullName: string;
  title: string;
  department: string;
  location: string;
  managerEmail: string;
  startDate: string | null;
  activeEffectiveDate: string | null;
  workerType: string;
  employeeType: string;
  managementChain: string;
  raw: Record<string, unknown>;
};

type Json = Record<string, unknown>;

/** The report's JSON keys. */
export const WORKDAY_KEYS = {
  email: "Email_-_Work",
  fullName: "Full_Name",
  title: "businessTitle",
  department: "Department",
  location: "location",
  managerEmail: "Managers_Email",
  startDate: "start_Date",
  activeEffectiveDate: "Effective_Date_for_Current_Position",
  workerType: "Worker_Type",
  employeeType: "Employee_Type",
} as const;

/** `Management_Chain_-_Level_02` to `_07`: the people above a worker, from the top down. */
export const WORKDAY_CHAIN_KEYS = [2, 3, 4, 5, 6, 7].map((n) => `Management_Chain_-_Level_0${n}`);

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
}

/** Workday's dates are ISO; anything else is treated as missing. */
function isoDate(value: unknown): string | null {
  const s = str(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

/** The row for one report entry, or null for a worker with no work email. */
export function toWorkdayRow(record: unknown): WorkdayEmployeeRow | null {
  const r: Json = record && typeof record === "object" && !Array.isArray(record) ? (record as Json) : {};
  const email = str(r[WORKDAY_KEYS.email]).toLowerCase();
  if (!email) return null;

  return {
    email,
    fullName: str(r[WORKDAY_KEYS.fullName]),
    title: str(r[WORKDAY_KEYS.title]),
    department: str(r[WORKDAY_KEYS.department]),
    location: str(r[WORKDAY_KEYS.location]),
    managerEmail: str(r[WORKDAY_KEYS.managerEmail]).toLowerCase(),
    startDate: isoDate(r[WORKDAY_KEYS.startDate]),
    activeEffectiveDate: isoDate(r[WORKDAY_KEYS.activeEffectiveDate]),
    workerType: str(r[WORKDAY_KEYS.workerType]),
    employeeType: str(r[WORKDAY_KEYS.employeeType]),
    managementChain: WORKDAY_CHAIN_KEYS.map((k) => str(r[k]))
      .filter(Boolean)
      .join(";"),
    raw: r,
  };
}

/** The `Authorization` header for Workday's token endpoint: the API client's id and secret. */
export function workdayBasicAuthorization(clientId: string, clientSecret: string): string {
  return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`;
}
