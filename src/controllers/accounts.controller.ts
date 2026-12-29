import type { RequestHandler } from "express";
import { accountOf } from "../middleware/account.js";
import { authOf } from "../middleware/auth.js";
import { createAccountBody, updateIndividualBody, updateOrganisationBody } from "../schemas/accounts.schema.js";
import * as accounts from "../services/accounts.service.js";

export const createAccount: RequestHandler = async (req, res) => {
  res.status(201).json(await accounts.createAccount(authOf(req).user, createAccountBody.parse(req.body)));
};

export const listMyAccounts: RequestHandler = async (req, res) => {
  res.json(await accounts.listMyAccounts(authOf(req).userId));
};

export const getAccount: RequestHandler = (req, res) => {
  const { account, role } = accountOf(req);
  res.json(accounts.accountView(account, role));
};

export const updateAccount: RequestHandler = async (req, res) => {
  const { account, role } = accountOf(req);
  // Each kind has its own fields, so the body is checked once the account is known.
  const schema = account.kind === "individual" ? updateIndividualBody : updateOrganisationBody;
  res.json(await accounts.updateAccount(account, role, schema.parse(req.body)));
};
