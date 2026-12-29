import type { RequestHandler } from "express";
import { accountOf } from "../middleware/account.js";
import { pipelineTemplateBody } from "../schemas/pipeline-template.schema.js";
import * as templates from "../services/pipeline-template.service.js";

export const getPipelineTemplate: RequestHandler = (req, res) => {
  res.json(templates.getPipelineTemplate(accountOf(req)));
};

export const setPipelineTemplate: RequestHandler = async (req, res) => {
  res.json(await templates.setPipelineTemplate(accountOf(req), pipelineTemplateBody.parse(req.body).stages));
};

export const resetPipelineTemplate: RequestHandler = async (req, res) => {
  res.json(await templates.resetPipelineTemplate(accountOf(req)));
};
