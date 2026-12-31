import { db } from "../lib/db.js";
import { fieldError, HttpError } from "../lib/http.js";
import type { AccountAccess } from "../middleware/account.js";
import { findEditableJob, findJob } from "./jobs.service.js";

/*
 * A job's team: team members and other lead hiring managers who work on it without leading it.
 * They see the job but don't edit it. The database keeps the team to those members, takes a
 * member off every team when they're removed or become an admin, and off a job's team when
 * they become its lead (migration add_job_team).
 */

const teamSelect = { membership: { select: { id: true, role: true, user: { select: { name: true } } } } } as const;
type TeamRow = { membership: { id: string; role: string; user: { name: string } } };

function teamMemberView(row: TeamRow) {
  return { memberId: row.membership.id, name: row.membership.user.name, role: row.membership.role as "team_member" | "lead_hiring_manager" };
}

function teamOf(jobId: string) {
  return db.jobTeamMember.findMany({ where: { jobId }, select: teamSelect, orderBy: { membership: { user: { name: "asc" } } } });
}

export async function listJobTeam(access: AccountAccess, jobId: string) {
  const job = await findJob(access, jobId);
  return { data: (await teamOf(job.id)).map(teamMemberView) };
}

/** Replaces the job's team with these members. */
export async function setJobTeam(access: AccountAccess, jobId: string, memberIds: string[]) {
  const job = await findEditableJob(access, jobId);
  const members = new Map(
    (await db.membership.findMany({ where: { id: { in: memberIds }, accountId: access.account.id }, select: { id: true, role: true } })).map(
      (m) => [m.id, m],
    ),
  );
  memberIds.forEach((memberId, i) => {
    const member = members.get(memberId);
    if (!member) throw fieldError(`memberIds.${i}`, "isn't a member of this account");
    if (memberId === job.leadId) throw fieldError(`memberIds.${i}`, "leads the job already");
    if (member.role !== "team_member" && member.role !== "lead_hiring_manager") {
      throw fieldError(`memberIds.${i}`, "sees every job already: the owner and admins aren't put on teams");
    }
  });

  await db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Job" WHERE "id" = ${job.id}::uuid FOR UPDATE`;
    if (locked.length === 0) throw new HttpError(404, "Job not found");
    await tx.jobTeamMember.deleteMany({ where: { jobId: job.id, membershipId: { notIn: memberIds } } });
    await tx.jobTeamMember.createMany({ data: memberIds.map((membershipId) => ({ jobId: job.id, membershipId })), skipDuplicates: true });
  });
  return { data: (await teamOf(job.id)).map(teamMemberView) };
}
