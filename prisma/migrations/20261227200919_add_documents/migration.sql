-- Milestone 6: one row per stored file. The bytes live in object storage.

-- CreateEnum
CREATE TYPE "DocumentOwner" AS ENUM ('seeker', 'account');

-- CreateEnum
CREATE TYPE "DocumentStatus" AS ENUM ('pending', 'processed', 'failed');

-- CreateTable
CREATE TABLE "Document" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "ownerType" "DocumentOwner" NOT NULL,
    "ownerId" UUID NOT NULL,
    "storageKey" TEXT NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "mimeType" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "text" TEXT,
    "status" "DocumentStatus" NOT NULL DEFAULT 'pending',
    "deleteAfter" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Document_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Document_storageKey_key" ON "Document"("storageKey");

-- CreateIndex
CREATE INDEX "Document_deleteAfter_idx" ON "Document"("deleteAfter");

-- CreateIndex
CREATE UNIQUE INDEX "Document_ownerType_ownerId_sha256_key" ON "Document"("ownerType", "ownerId", "sha256");

-- Checks Prisma can't express in the schema: a real SHA-256 in lowercase hex
-- (so the same file always matches itself), and no empty files.
ALTER TABLE "Document" ADD CONSTRAINT "Document_sha256_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$');
ALTER TABLE "Document" ADD CONSTRAINT "Document_sizeBytes_check" CHECK ("sizeBytes" > 0);
