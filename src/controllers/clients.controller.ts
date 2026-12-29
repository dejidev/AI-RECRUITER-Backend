import type { RequestHandler } from "express";
import { accountOf } from "../middleware/account.js";
import { clientParams, createClientBody, updateClientBody } from "../schemas/clients.schema.js";
import * as clients from "../services/clients.service.js";

export const listClients: RequestHandler = async (req, res) => {
  res.json(await clients.listClients(accountOf(req)));
};

export const createClient: RequestHandler = async (req, res) => {
  res.status(201).json(await clients.createClient(accountOf(req), createClientBody.parse(req.body)));
};

export const updateClient: RequestHandler = async (req, res) => {
  const { clientId } = clientParams.parse(req.params);
  res.json(await clients.updateClient(accountOf(req), clientId, updateClientBody.parse(req.body)));
};

export const deleteClient: RequestHandler = async (req, res) => {
  await clients.deleteClient(accountOf(req), clientParams.parse(req.params).clientId);
  res.status(204).end();
};
