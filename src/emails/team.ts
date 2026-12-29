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
