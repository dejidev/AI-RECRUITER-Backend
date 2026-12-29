import type { AccountRole } from "../generated/prisma/client.js";
import { formatTime, frontendLink, render, type Message } from "./layout.js";

/*
 * Emails about a hiring account's team. The account's and the inviter's names are typed by
 * users, so they appear as plain text (render escapes them) and never as a link.
 */

export const ROLE_WITH_ARTICLE: Record<AccountRole, string> = {
  owner: "the owner",
  admin: "an admin",
  lead_hiring_manager: "a lead hiring manager",
  team_member: "a team member",
};

/** Invites someone to join a hiring account. The link opens the frontend's invitation page. */
export function invitationMessage(input: {
  accountName: string;
  inviterName: string;
  role: AccountRole;
  token: string;
  expiresAt: Date;
}): Message {
  return render({
    subject: `${input.inviterName} invited you to join ${input.accountName} on AI Recruiter`,
    paragraphs: [
      "Hello,",
      `${input.inviterName} invited you to join ${input.accountName} on AI Recruiter as ${ROLE_WITH_ARTICLE[input.role]}, to post jobs and review candidates together.`,
      `The invitation is for this email address. It expires on ${formatTime(input.expiresAt)} (West Africa Time).`,
    ],
    button: { label: "See the invitation", url: frontendLink("/invitation", { token: input.token }) },
    footer: ["If you weren't expecting this, ignore this email: nothing happens unless you accept."],
  });
}

/** Sent to both sides when ownership moves: the new owner, and the previous one (now an admin). */
export function ownershipTransferredMessage(input: {
  accountName: string;
  previousOwnerName: string;
  newOwnerName: string;
  to: "previous" | "new";
}): Message {
  if (input.to === "new") {
    return render({
      subject: `You're now the owner of ${input.accountName} on AI Recruiter`,
      paragraphs: [
        "Hello,",
        `${input.previousOwnerName} made you the owner of ${input.accountName}. They're now an admin of it.`,
        "As the owner, nobody can remove you, and only you can close the account or make someone else its owner.",
      ],
      footer: ["You're receiving this because ownership of a hiring account changed."],
    });
  }
  return render({
    subject: `You made ${input.newOwnerName} the owner of ${input.accountName}`,
    paragraphs: [
      "Hello,",
      `You made ${input.newOwnerName} the owner of ${input.accountName} on AI Recruiter. You're now an admin of it.`,
      `If it wasn't you, someone knows your password: set a new one now at ${frontendLink("/forgot-password")}`,
    ],
    footer: ["You're receiving this because ownership of a hiring account changed."],
  });
}
