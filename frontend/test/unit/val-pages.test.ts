import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MAX_READ, READABLE, describePages, fitToRead, hideCredentials, listedFor, pageList, readablePath } from "../../src/lib/val/pages";
import { issueTicket, isTicket, redeemTicket } from "../../src/lib/val/ticket";
import { PERSONAS } from "../support/access";

describe("the pages Val may read", () => {
  it("are GETs that take a token and answer with data", () => {
    assert.ok(READABLE.length > 150);
    for (const e of READABLE) assert.ok(e.method === "GET" && e.token && e.access !== "internal", e.path);
  });

  it("leave out files, attendees' passwords and calls to other services", () => {
    const paths = new Set(READABLE.map((e) => e.path));
    for (const path of [
      "/api/attend/{id}",
      "/api/cloud-status",
      "/api/backups",
      "/api/tokens",
      "/api/lab-images/{id}",
      "/api/logistics/food-orders/{id}/pdf",
      "/api/recordings/{takeId}/{kind}/file",
    ]) {
      assert.ok(!paths.has(path), path);
    }
  });

  it("are listed for someone only when their roles could open them", () => {
    const paths = (access: Parameters<typeof listedFor>[0]) => new Set(listedFor(access).map((e) => e.path));
    assert.ok(paths(PERSONAS.platform).has("/api/audit"));
    assert.ok(!paths(PERSONAS.nobody).has("/api/audit"));
    assert.equal(listedFor(PERSONAS.platform).length, READABLE.length);
    assert.match(pageList(PERSONAS.platform), /^\/api\/users\?.*\bq\b.*: /m);
  });
});

describe("a path Val asks for", () => {
  it("is matched to its page, with its query", () => {
    const found = readablePath("/api/runs/abc/?x=1", { q: "a b" });
    assert.equal(found?.endpoint.path, "/api/runs/{id}");
    assert.equal(found?.url.pathname, "/api/runs/abc");
    assert.equal(found?.url.searchParams.get("q"), "a b");
  });

  it("is refused when it is not one of them", () => {
    for (const path of [
      "https://example.com/api/users",
      "//example.com/api/users",
      "/api/../admin-settings",
      "/api/runs/../backups",
      "/api/backups",
      "/api/tokens",
      "/api/attend/abc",
      "/api/no-such-page",
      "api/users",
      "/users",
    ]) {
      assert.equal(readablePath(path), null, path);
    }
  });

  it("can be described first, by its pattern or filled in", () => {
    const [pattern, filled, none] = describePages(["/api/runs/{id}", "/api/runs/abc", "/api/tokens"]);
    assert.equal(pattern!.path, "/api/runs/{id}");
    assert.equal(filled!.path, "/api/runs/{id}");
    assert.ok("error" in none!);
  });
});

describe("what Val reads", () => {
  it("has credentials hidden, however deep, and the rest left alone", () => {
    assert.deepEqual(
      hideCredentials({
        accounts: [{ email: "a@b.c", tempPassword: "hunter2", azureAccessPass: "x", note: null }],
        secrets: [{ identifier: "npm", value: 3 }],
        apiKeys: ["k1"],
        accessToken: "t",
        tokens: [{ name: "mine" }],
      }),
      {
        accounts: [{ email: "a@b.c", tempPassword: "[hidden]", azureAccessPass: "[hidden]", note: null }],
        secrets: [{ identifier: "npm", value: 3 }],
        apiKeys: ["[hidden]"],
        accessToken: "[hidden]",
        tokens: [{ name: "mine" }],
      },
    );
  });

  it("is cut to size, keeping totals and saying what was left out", () => {
    const small = { rows: [1, 2], total: 2 };
    assert.deepEqual(fitToRead(small), { data: small, cut: false });
    const { data, cut } = fitToRead({ total: 100, rows: Array.from({ length: 100 }, (_, id) => ({ id, text: "x".repeat(1_000) })) });
    const kept = data as { total: number; rows: unknown[] };
    assert.ok(cut && JSON.stringify(data).length <= MAX_READ);
    assert.equal(kept.total, 100);
    assert.equal(kept.rows.at(-1), `(${100 - (kept.rows.length - 1)} more left out here)`);
  });
});

describe("a ticket", () => {
  const bearer = { id: "u1", email: "a@b.c", access: PERSONAS.nobody };
  const get = (path: string, method = "GET") => ({ method, url: `http://127.0.0.1:3000${path}` });

  it("stands for the asker once, on its own path", () => {
    const ticket = issueTicket(bearer, "/api/runs");
    assert.ok(isTicket(ticket) && !ticket.startsWith("wo_"));
    assert.deepEqual(redeemTicket(ticket, get("/api/runs?q=x")), bearer);
    assert.equal(redeemTicket(ticket, get("/api/runs?q=x")), null);
  });

  it("is refused for another path, for a change, when late, or when made up", () => {
    assert.equal(redeemTicket(issueTicket(bearer, "/api/runs"), get("/api/users")), null);
    assert.equal(redeemTicket(issueTicket(bearer, "/api/runs"), get("/api/runs", "POST")), null);
    assert.equal(redeemTicket(issueTicket(bearer, "/api/runs"), get("/api/runs"), Date.now() + 60_000), null);
    assert.equal(redeemTicket("valticket_made-up", get("/api/runs")), null);
  });
});
