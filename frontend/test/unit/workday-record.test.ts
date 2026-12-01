/**
 * One row of Workday's Sales Bootcamp report as the sync stores it. The keys
 * are the ones the report sends in JSON (not its column names), and Workday
 * leaves out any column that is empty for a worker.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { toWorkdayRow, workdayBasicAuthorization } from "@/lib/evals/workday-record";

const FULL = {
  "Email_-_Work": " Pat.Example@Harness.io ",
  Full_Name: "Pat Example",
  businessTitle: "Senior Sales Engineer",
  Department: "Sales Engineering",
  location: "US Remote - Texas",
  Managers_Email: "Sam.Lead@harness.io",
  start_Date: "2024-03-04",
  Effective_Date_for_Current_Position: "2025-01-06",
  Worker_Type: "Employee",
  Employee_Type: "Regular",
  "Management_Chain_-_Level_02": "Top Person",
  "Management_Chain_-_Level_03": "Mid Person",
  "Management_Chain_-_Level_04": "Sam Lead",
};

describe("toWorkdayRow", () => {
  test("reads every column by the key Workday sends", () => {
    assert.deepEqual(toWorkdayRow(FULL), {
      email: "pat.example@harness.io",
      fullName: "Pat Example",
      title: "Senior Sales Engineer",
      department: "Sales Engineering",
      location: "US Remote - Texas",
      managerEmail: "sam.lead@harness.io",
      startDate: "2024-03-04",
      activeEffectiveDate: "2025-01-06",
      workerType: "Employee",
      employeeType: "Regular",
      managementChain: "Top Person;Mid Person;Sam Lead",
      raw: FULL,
    });
  });

  test("a column Workday left out is empty, not an error", () => {
    const row = toWorkdayRow({ "Email_-_Work": "cc@harness.io", Worker_Type: "Contingent Worker" });
    assert.equal(row?.department, "");
    assert.equal(row?.employeeType, "");
    assert.equal(row?.managerEmail, "");
    assert.equal(row?.managementChain, "");
    assert.equal(row?.startDate, null);
    assert.equal(row?.workerType, "Contingent Worker");
  });

  test("a worker with no work email is skipped", () => {
    assert.equal(toWorkdayRow({ Full_Name: "No Email", businessTitle: "Tester" }), null);
    assert.equal(toWorkdayRow({ "Email_-_Work": "  " }), null);
    assert.equal(toWorkdayRow(null), null);
    assert.equal(toWorkdayRow([]), null);
  });

  test("a date that is not ISO is missing", () => {
    const row = toWorkdayRow({ ...FULL, start_Date: "03/04/2024", Effective_Date_for_Current_Position: 20250106 });
    assert.equal(row?.startDate, null);
    assert.equal(row?.activeEffectiveDate, null);
  });

  test("the chain keeps the levels in order and skips gaps", () => {
    const row = toWorkdayRow({
      "Email_-_Work": "a@harness.io",
      "Management_Chain_-_Level_07": "Last",
      "Management_Chain_-_Level_02": "First",
    });
    assert.equal(row?.managementChain, "First;Last");
  });
});

describe("workdayBasicAuthorization", () => {
  test("is the client id and secret in HTTP Basic", () => {
    assert.equal(workdayBasicAuthorization("id", "secret"), `Basic ${Buffer.from("id:secret").toString("base64")}`);
  });
});
