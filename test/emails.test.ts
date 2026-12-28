import assert from "node:assert/strict";
import { test } from "node:test";
import { signUpAttemptMessage, verifyEmailMessage } from "../src/emails/account.js";
import { escapeHtml, frontendLink, render } from "../src/emails/layout.js";
import { env } from "../src/env.js";

// The email templates: what they say, where they link, and that nothing becomes HTML.

test("the verification email links to the frontend's confirm page with the token", () => {
  const message = verifyEmailMessage("abc_DEF-123");
  const link = `${env.FRONTEND_URL}/verify-email?token=abc_DEF-123`;
  assert.equal(message.subject, "Confirm your email address");
  assert.ok(message.text.includes(link), "plain text has the link");
  assert.ok(message.html.includes(`href="${link}"`), "HTML has the link");
  assert.match(message.text, /expires in 24 hours/);
  assert.match(message.text, /^Hello,/, "greets without a name");
});

test("the sign-up notice links to sign-in and forgot-password, and says nothing changed", () => {
  const message = signUpAttemptMessage();
  assert.equal(message.subject, "Someone tried to sign up with your email address");
  assert.ok(message.text.includes(`${env.FRONTEND_URL}/sign-in`));
  assert.ok(message.text.includes(`${env.FRONTEND_URL}/forgot-password`));
  assert.match(message.text, /Nothing about your account has changed/);
  assert.ok(!message.text.includes("verify-email"), "no verification link");
});

test("text is escaped in the HTML version, links included", () => {
  const message = render({
    subject: "<b>Hi</b>",
    paragraphs: [`<script>alert("x")</script> & 'quotes'`],
    button: { label: "Go <now>", url: "https://x.example/a?b=1&c=<2>" },
    footer: ["<i>small</i>"],
  });
  assert.ok(!message.html.includes("<script>"));
  assert.ok(!message.html.includes("<i>small"));
  assert.ok(message.html.includes("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;quotes&#39;"));
  assert.ok(message.html.includes('href="https://x.example/a?b=1&amp;c=&lt;2&gt;"'));
  assert.ok(message.html.includes("<title>&lt;b&gt;Hi&lt;/b&gt;</title>"));
  assert.ok(message.text.includes(`<script>alert("x")</script>`), "plain text stays as written");
  assert.equal(escapeHtml(`&<>"'`), "&amp;&lt;&gt;&quot;&#39;");
});

test("links keep a path in FRONTEND_URL and encode their parameters", () => {
  assert.equal(frontendLink("/verify-email", { token: "a b&c" }), `${env.FRONTEND_URL}/verify-email?token=a+b%26c`);
  assert.equal(frontendLink("sign-in"), `${env.FRONTEND_URL}/sign-in`);
});
