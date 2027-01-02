import { Router } from "express";
import { accountsRouter } from "./accounts.routes.js";
import { adminJobsRouter } from "./admin-jobs.routes.js";
import { employersRouter, publicJobsRouter } from "./public-jobs.routes.js";
import { adminRouter } from "./admin.routes.js";
import { authRouter } from "./auth.routes.js";
import { clientsRouter } from "./clients.routes.js";
import { docsRouter } from "./docs.routes.js";
import { jobLifecycleRouter } from "./job-lifecycle.routes.js";
import { jobTeamRouter } from "./job-team.routes.js";
import { jobsRouter } from "./jobs.routes.js";
import { accountJoinRequestsRouter, myJoinRequestsRouter } from "./join-requests.routes.js";
import { meRouter } from "./me.routes.js";
import { metaRouter } from "./meta.routes.js";
import { pipelineTemplateRouter } from "./pipeline-template.routes.js";
import { questionsRouter } from "./questions.routes.js";
import { stagesRouter } from "./stages.routes.js";
import { invitationsRouter, teamRouter } from "./team.routes.js";

/**
 * The new API. app.ts mounts this under /v1, and each feature adds its router here
 * as it is built. Any other /v1 path answers 404 in the standard error format.
 */
export const v1Router = Router();

v1Router.use(docsRouter);
v1Router.use("/auth", authRouter);
v1Router.use("/me", meRouter);
v1Router.use("/meta", metaRouter);
v1Router.use("/accounts", accountsRouter);
v1Router.use("/accounts/:accountId", teamRouter);
v1Router.use("/accounts/:accountId/join-requests", accountJoinRequestsRouter);
v1Router.use("/accounts/:accountId/clients", clientsRouter);
v1Router.use("/accounts/:accountId/pipeline-template", pipelineTemplateRouter);
v1Router.use("/accounts/:accountId/jobs/:jobId/stages", stagesRouter);
v1Router.use("/accounts/:accountId/jobs/:jobId/questions", questionsRouter);
v1Router.use("/accounts/:accountId/jobs/:jobId/team", jobTeamRouter);
v1Router.use("/accounts/:accountId/jobs/:jobId", jobLifecycleRouter);
v1Router.use("/accounts/:accountId/jobs", jobsRouter);
v1Router.use("/jobs", publicJobsRouter);
v1Router.use("/employers", employersRouter);
v1Router.use("/invitations", invitationsRouter);
v1Router.use("/join-requests", myJoinRequestsRouter);
v1Router.use("/admin/jobs", adminJobsRouter);
v1Router.use("/admin", adminRouter);
