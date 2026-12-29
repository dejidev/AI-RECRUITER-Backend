import { z } from "zod";
import type { User } from "../generated/prisma/client.js";
import { describeDevice } from "../lib/user-agent.js";
import { id } from "./common.schema.js";

/** A person's name, trimmed. */
export const name = z
  .string()
  .trim()
  .min(1, "is required")
  .max(100, "must be 100 characters or fewer")
  .meta({ example: "Ada Obi" });

/** A phone number in international format: a plus sign, then 8 to 15 digits. */
export const phone = z
  .string()
  .regex(/^\+[1-9][0-9]{7,14}$/, "must be in international format, such as +2348012345678")
  .meta({ example: "+2348012345678" });

/** The signed-in user, as GET /v1/me and sign-in return it. */
export const meBody = z
  .strictObject({
    id,
    email: z.email(),
    emailVerified: z.boolean().meta({ description: "Whether the address was confirmed through an emailed link." }),
    twoStepEnabled: z.boolean().meta({ description: "Whether signing in needs a code from an authenticator app." }),
    name: z.string(),
    phone: z.string().nullable(),
    kind: z.enum(["member", "staff"]).meta({
      description: "`member` for everyone who signs up; `staff` for platform staff.",
    }),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "Me" });

/** The fields of meBody, from a User row. Never sends the password hash or the status. */
export function meView(user: User): z.input<typeof meBody> {
  return {
    id: user.id,
    email: user.email,
    emailVerified: user.emailVerifiedAt !== null,
    twoStepEnabled: user.twoStepEnabledAt !== null,
    name: user.name,
    phone: user.phone,
    kind: user.kind,
    createdAt: user.createdAt.toISOString(),
  };
}

/** PATCH /v1/me: the fields a user can change here. Email and password have their own steps. */
export const updateMeBody = z
  .strictObject({
    name: name.optional(),
    phone: phone.nullable().optional().meta({ description: "`null` removes the phone number." }),
  })
  .refine((b) => b.name !== undefined || b.phone !== undefined, "send name, phone or both");

/** One signed-in device, as the device list shows it. */
export const sessionBody = z
  .strictObject({
    id,
    device: z.string().meta({
      description: 'A short description from the browser\'s user agent, such as "Chrome on Windows".',
      example: "Chrome on Windows",
    }),
    userAgent: z.string().nullable().meta({ description: "How the browser or app described itself." }),
    ipAddress: z.string().nullable().meta({ description: "The IP address it signed in from." }),
    signedInAt: z.iso.datetime(),
    lastActiveAt: z.iso.datetime().meta({
      description: "When it last got a new access token: within about 15 minutes of its last use.",
    }),
    current: z.boolean().meta({ description: "Whether this is the device making the request." }),
  })
  .meta({ id: "Session" });

export function sessionView(
  session: { id: string; userAgent: string | null; ipAddress: string | null; createdAt: Date; refreshedAt: Date },
  currentSessionId: string,
): z.input<typeof sessionBody> {
  return {
    id: session.id,
    device: describeDevice(session.userAgent),
    userAgent: session.userAgent,
    ipAddress: session.ipAddress,
    signedInAt: session.createdAt.toISOString(),
    lastActiveAt: session.refreshedAt.toISOString(),
    current: session.id === currentSessionId,
  };
}

export const sessionParams = z.object({ sessionId: id });

/** The email topics a user can turn off or on, and what each covers. */
const emailTopics = {
  applicationUpdates: z.boolean().meta({ description: "Changes to the applications you made. On by default." }),
  newApplicants: z.boolean().meta({ description: "New applicants for your job posts. On by default." }),
  interviewReminders: z.boolean().meta({ description: "Reminders before your interviews. On by default." }),
  productNews: z.boolean().meta({ description: "News and offers from AI Recruiter. Off until you turn it on." }),
};

/** Which emails the user wants, by topic. Emails about the account's security always go. */
export const notificationSettingsBody = z
  .strictObject({ email: z.strictObject(emailTopics) })
  .meta({ id: "NotificationSettings" });

export type EmailTopics = z.infer<typeof notificationSettingsBody>["email"];

/** PATCH /v1/me/notification-settings: the topics to change; the others stay as they are. */
export const updateNotificationSettingsBody = z.strictObject({
  email: z
    .strictObject(emailTopics)
    .partial()
    .refine((topics) => Object.keys(topics).length > 0, "send at least one topic"),
});
