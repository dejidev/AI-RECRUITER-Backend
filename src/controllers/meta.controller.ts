import type { RequestHandler, Response } from "express";
import * as meta from "../services/meta.service.js";

// The lists rarely change, so browsers and CDNs may keep them for an hour. Express adds an
// ETag, so asking again after that costs a 304 when nothing changed.
const cacheable = (res: Response) => res.set("Cache-Control", "public, max-age=3600");

export const listCategories: RequestHandler = async (_req, res) => {
  cacheable(res).json(await meta.listCategories());
};

export const listLocations: RequestHandler = async (_req, res) => {
  cacheable(res).json(await meta.listLocations());
};

export const listSkills: RequestHandler = async (_req, res) => {
  cacheable(res).json(await meta.listSkills());
};
