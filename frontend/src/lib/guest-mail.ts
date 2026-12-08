/** The sign-in link's email, as the RFC 822 message Gmail's `messages.send` takes. Pure, so it is tested without Google. */

/** A header value with anything outside ASCII as an RFC 2047 encoded word, and no line break a caller could smuggle in. */
export function headerValue(value: string): string {
  const flat = value.replace(/[\r\n]+/g, " ").trim();
  return /^[\x20-\x7e]*$/.test(flat) ? flat : `=?UTF-8?B?${Buffer.from(flat, "utf8").toString("base64")}?=`;
}

function wrapped(base64: string): string {
  return base64.replace(/(.{76})/g, "$1\r\n");
}

/** The sign-in link's message, base64url, as Gmail's `raw` field wants it. */
export function guestLinkMessage(input: { from: string; to: string; url: string; host: string; minutes: number }): string {
  const { from, to, url, host, minutes } = input;
  const text = `Sign in to ${host}\n\n${url}\n\nThe link works once and expires in ${minutes} minutes. If you didn't ask for it, ignore this email.\n`;
  const html =
    `<p>Sign in to <strong>${escapeHtml(host)}</strong>:</p>` +
    `<p><a href="${escapeHtml(url)}">Sign in</a></p>` +
    `<p>The link works once and expires in ${minutes} minutes. If you didn't ask for it, ignore this email.</p>`;
  const boundary = `guest-link-${Math.random().toString(36).slice(2)}`;
  const body = [
    `From: ${headerValue(from)}`,
    `To: ${headerValue(to)}`,
    `Subject: ${headerValue(`Sign in to ${host}`)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrapped(Buffer.from(text, "utf8").toString("base64")),
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrapped(Buffer.from(html, "utf8").toString("base64")),
    `--${boundary}--`,
    "",
  ].join("\r\n");
  return Buffer.from(body, "utf8").toString("base64url");
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
