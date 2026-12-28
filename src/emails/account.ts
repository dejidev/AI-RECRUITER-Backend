import { frontendLink, type Message, render } from "./layout.js";

/*
 * Emails about signing up. Neither uses the person's name: whoever signed up typed it, and
 * they may not own the address, so it could carry someone else's message to its owner.
 */

/** How long a verification link works. */
export const VERIFY_EMAIL_HOURS = 24;

/** The link to confirm an address, sent after sign-up and when asked for again. */
export function verifyEmailMessage(token: string): Message {
  return render({
    subject: "Confirm your email address",
    paragraphs: [
      "Hello,",
      "Please confirm this email address for your AI Recruiter account.",
      `The link works once and expires in ${VERIFY_EMAIL_HOURS} hours.`,
    ],
    button: { label: "Confirm my email address", url: frontendLink("/verify-email", { token }) },
    footer: ["If you didn't create an AI Recruiter account, ignore this email and the address stays unconfirmed."],
  });
}

/** Sent instead of a sign-up answer when the address already has an account. */
export function signUpAttemptMessage(): Message {
  return render({
    subject: "Someone tried to sign up with your email address",
    paragraphs: [
      "Hello,",
      "Someone tried to create an AI Recruiter account with this email address, which already has one.",
      `If it was you, sign in instead: ${frontendLink("/sign-in")}`,
      `Forgotten your password? Set a new one: ${frontendLink("/forgot-password")}`,
    ],
    footer: ["If it wasn't you, you can ignore this email. Nothing about your account has changed."],
  });
}
