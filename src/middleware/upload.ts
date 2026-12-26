import multer from "multer";

/** Keeps the uploaded CV in memory: one file, at most 5 MB. */
export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 5 },
});
