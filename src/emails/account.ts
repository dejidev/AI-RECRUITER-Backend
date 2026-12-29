import { formatTime, frontendLink, type Message, render } from "./layout.js";

/*
 * Emails about signing up and passwords. Neither uses the person's name: whoever signed up typed it, and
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

/** Sent when wrong passwords lock an account's sign-in. */
export function accountLockedMessage(minutes: number): Message {
  return render({
    subject: `Signing in to your account is paused for ${minutes} minutes`,
    paragraphs: [
      "Hello,",
      `Someone got the password of your AI Recruiter account wrong 10 times in a row, so signing in with it is paused for ${minutes} minutes.`,
      `If it was you, wait, or set a new password now: ${frontendLink("/forgot-password")}`,
    ],
    footer: [
      "If it wasn't you: those tries failed, so nobody got in with them. If you use the same password on another site, change it there.",
    ],
  });
}

/** Sent when the account signs in from a browser or device it hasn't used before. */
export function newSignInMessage(signIn: { device: string; ipAddress: string | null; at: Date }): Message {
  return render({
    subject: "New sign-in to your account",
    paragraphs: [
      "Hello,",
      "Your AI Recruiter account was just signed in to from a browser or device it hasn't used before:",
      `${signIn.device}, IP address ${signIn.ipAddress ?? "unknown"}, on ${formatTime(signIn.at)} (West Africa Time).`,
      "If it was you, there's nothing to do.",
      `If it wasn't, set a new password now, which signs out every device: ${frontendLink("/forgot-password")}`,
    ],
    footer: ["Security emails like this one can't be turned off."],
  });
}

/** How long a password reset link works. */
export const RESET_PASSWORD_HOURS = 1;

/** The link to set a new password, sent when someone asks for it. */
export function resetPasswordMessage(token: string): Message {
  return render({
    subject: "Reset your password",
    paragraphs: [
      "Hello,",
      "Someone asked to reset the password of the AI Recruiter account with this email address.",
      "The link works once and expires in 1 hour. Setting a new password signs out every device.",
    ],
    button: { label: "Set a new password", url: frontendLink("/reset-password", { token }) },
    footer: ["If it wasn't you, ignore this email: your password stays the same."],
  });
}

/** Sent after the password changes, so the owner hears of a change they didn't make. */
export function passwordChangedMessage(how: "reset" | "change"): Message {
  return render({
    subject: "Your password was changed",
    paragraphs: [
      "Hello,",
      how === "reset"
        ? "The password of your AI Recruiter account was just reset with a link sent to this address, and every device was signed out."
        : "The password of your AI Recruiter account was just changed, and every other device was signed out.",
      `If it wasn't you, set a new password now: ${frontendLink("/forgot-password")}`,
    ],
    footer: ["If it was you, there's nothing more to do."],
  });
}

/** How long a link to confirm a new email address works. */
export const CHANGE_EMAIL_HOURS = 24;

/** Sent to the new address when someone asks to change an account's email to it. */
export function changeEmailMessage(token: string): Message {
  return render({
    subject: "Confirm your new email address",
    paragraphs: [
      "Hello,",
      "Someone asked to change the email address of an AI Recruiter account to this one. The change happens when you confirm it.",
      `The link works once and expires in ${CHANGE_EMAIL_HOURS} hours.`,
    ],
    button: { label: "Confirm my new email address", url: frontendLink("/confirm-email-change", { token }) },
    footer: ["If it wasn't you, ignore this email: nothing changes."],
  });
}

/** Sent instead of that link when the new address already has an account. */
export function emailTakenMessage(): Message {
  return render({
    subject: "Someone tried to use your email address",
    paragraphs: [
      "Hello,",
      "Someone tried to change the email address of another AI Recruiter account to this one. This address already has an account, so nothing changed.",
      `If you meant to sign in, you can do so here: ${frontendLink("/sign-in")}`,
    ],
    footer: ["If it wasn't you, you can ignore this email. Nothing about your account has changed."],
  });
}

/** How long the old address can undo an email change. */
export const UNDO_EMAIL_CHANGE_DAYS = 7;

/** Sent to the old address after the email changes, if that address was confirmed. */
export function emailChangedMessage(newEmail: string, undoToken: string): Message {
  return render({
    subject: "Your email address was changed",
    paragraphs: [
      "Hello,",
      `The email address of your AI Recruiter account was just changed to ${newEmail}. Emails about the account now go there.`,
      `If it wasn't you, undo the change. This puts this address back and signs out every device. The link works for ${UNDO_EMAIL_CHANGE_DAYS} days.`,
    ],
    button: { label: "Undo this change", url: frontendLink("/undo-email-change", { token: undoToken }) },
    footer: ["If it was you, there's nothing more to do."],
  });
}

/** Sent to the restored address after an email change is undone. */
export function emailChangeUndoneMessage(): Message {
  return render({
    subject: "Your email address is back",
    paragraphs: [
      "Hello,",
      "The email address change on your AI Recruiter account was undone. This address is the account's again, and every device was signed out.",
      `Whoever changed it may know your password, so set a new one now: ${frontendLink("/forgot-password")}`,
    ],
    footer: ["If you didn't undo the change, reply to this email."],
  });
}

/** Something changed about two-step verification. */
export type TwoStepEvent = "on" | "off" | "reset" | "new-recovery-codes" | "recovery-code-used";

/** Sent for each change to two-step verification, so the owner hears of one they didn't make. */
export function twoStepMessage(event: TwoStepEvent, recoveryCodesLeft: number): Message {
  const ifNotYou = "If it wasn't you, reply to this email and we'll help you get back into your account.";
  switch (event) {
    case "on":
      return render({
        subject: "Two-step verification is on",
        paragraphs: [
          "Hello,",
          "Two-step verification was just turned on for your AI Recruiter account. Signing in now needs a code from your authenticator app, or one of your recovery codes.",
          "Keep the recovery codes somewhere safe: they're the way in if you lose your phone.",
        ],
        footer: [ifNotYou],
      });
    case "off":
      return render({
        subject: "Two-step verification is off",
        paragraphs: [
          "Hello,",
          "Two-step verification was just turned off for your AI Recruiter account. Signing in now needs only the password.",
        ],
        footer: [`If it wasn't you, set a new password now: ${frontendLink("/forgot-password")}`],
      });
    case "reset":
      return render({
        subject: "Our support team turned off two-step verification",
        paragraphs: [
          "Hello,",
          "Our support team turned off two-step verification for your AI Recruiter account, after checking it was you who asked. Signing in now needs only the password, and every device was signed out.",
          "Once you're signed in, turn it back on under two-step verification in your account settings.",
        ],
        footer: [`If you didn't ask for this, set a new password now and reply to this email: ${frontendLink("/forgot-password")}`],
      });
    case "new-recovery-codes":
      return render({
        subject: "New recovery codes",
        paragraphs: [
          "Hello,",
          "New recovery codes were just made for your AI Recruiter account. The old ones no longer work.",
        ],
        footer: [ifNotYou],
      });
    case "recovery-code-used":
      return render({
        subject: "A recovery code was used to sign in",
        paragraphs: [
          "Hello,",
          `A recovery code was just used to sign in to your AI Recruiter account. Each works once; you have ${recoveryCodesLeft} left.`,
          recoveryCodesLeft <= 3
            ? "Make new ones soon, under two-step verification in your account settings."
            : "You can make new ones at any time, under two-step verification in your account settings.",
        ],
        footer: [`If it wasn't you, set a new password now: ${frontendLink("/forgot-password")}`],
      });
  }
}
