import type { RequestHandler } from "express";
import { HttpError } from "../lib/http.js";
import { accountOf } from "../middleware/account.js";
import { authOf } from "../middleware/auth.js";
import {
  accountParams,
  confirmDomainBody,
  createAccountBody,
  domainVerificationBody,
  lookupQuery,
  updateIndividualBody,
  updateOrganisationBody,
} from "../schemas/accounts.schema.js";
import * as accounts from "../services/accounts.service.js";
import * as verification from "../services/verification.service.js";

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

export const setLogo: RequestHandler = async (req, res) => {
  if (!req.file) throw new HttpError(400, "Send the logo as a file in the `logo` field", { code: "INVALID_UPLOAD" });
  const { account, role } = accountOf(req);
  res.json(await accounts.setLogo(account, role, { buffer: req.file.buffer, originalName: req.file.originalname }));
};

export const removeLogo: RequestHandler = async (req, res) => {
  await accounts.removeLogo(accountOf(req).account);
  res.status(204).end();
};

/** Public: redirects to a short-lived link, so pages can use a stable address in <img>. */
export const getLogo: RequestHandler = async (req, res) => {
  const link = await accounts.logoLink(accountParams.parse(req.params).accountId);
  if (!link) throw new HttpError(404, "This hiring account has no logo");
  // Browsers may reuse the redirect while the link still works.
  res.set("Cache-Control", "private, max-age=240");
  res.redirect(302, link.url);
};

export const requestDomainVerification: RequestHandler = async (req, res) => {
  const { email } = domainVerificationBody.parse(req.body);
  res.json(await verification.requestDomainVerification(accountOf(req), authOf(req).user, email));
};

export const confirmDomainVerification: RequestHandler = async (req, res) => {
  res.json(await verification.confirmDomainVerification(accountOf(req), confirmDomainBody.parse(req.body).code));
};

export const lookupAccounts: RequestHandler = async (req, res) => {
  res.json(await accounts.lookupAccounts(lookupQuery.parse(req.query).q));
};
