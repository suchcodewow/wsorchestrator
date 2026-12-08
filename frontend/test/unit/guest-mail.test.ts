/** The sign-in link's email: what Gmail is handed, and that nothing in it can add a header. */

import { test } from "node:test";
import assert from "node:assert/strict";

import { guestLinkMessage, headerValue } from "../../src/lib/guest-mail";

function decoded(raw: string): string {
  return Buffer.from(raw, "base64url").toString("utf8");
}

test("the message names who it is from and to, and carries the link in both parts", () => {
  const mime = decoded(
    guestLinkMessage({
      from: "events@example.com",
      to: "guest@example.org",
      url: "https://app.example.com/cb?token=a&x=1",
      host: "app.example.com",
      minutes: 60,
    }),
  );
  assert.match(mime, /^From: events@example.com\r\nTo: guest@example.org\r\nSubject: Sign in to app.example.com\r\n/);
  assert.match(mime, /multipart\/alternative/);
  const parts = [...mime.matchAll(/Content-Transfer-Encoding: base64\r\n\r\n([\s\S]*?)\r\n--/g)].map((m) =>
    Buffer.from(m[1].replace(/\r\n/g, ""), "base64").toString("utf8"),
  );
  assert.equal(parts.length, 2);
  assert.match(parts[0], /https:\/\/app\.example\.com\/cb\?token=a&x=1/);
  assert.match(parts[1], /href="https:\/\/app\.example\.com\/cb\?token=a&amp;x=1"/);
  assert.match(parts[0], /expires in 60 minutes/);
});

test("a header value cannot carry a line break or non-ASCII text raw", () => {
  assert.equal(headerValue("guest@example.org\r\nBcc: someone@else.com"), "guest@example.org Bcc: someone@else.com");
  assert.match(headerValue("Zoë <z@example.org>"), /^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
  assert.equal(headerValue("plain@example.org"), "plain@example.org");
});
