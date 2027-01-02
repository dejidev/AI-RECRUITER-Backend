-- Milestone 20: each hiring account's address on the job board, such as "paystack" in
-- /employers/paystack. The database makes it when an account is created, whoever creates it
-- (the API, a script or a test), and keeps it when the account is renamed.

-- For turning "Ọlá Foods" into "ola-foods".
CREATE EXTENSION IF NOT EXISTS unaccent;

-- AlterTable
ALTER TABLE "HiringAccount" ADD COLUMN     "slug" TEXT NOT NULL DEFAULT ''::text;

-- A free slug for an account with this name: the name in lowercase letters, digits and
-- dashes, with "-2", "-3"... added if it's taken. An individual gets their first name and a
-- random part instead, so the address doesn't carry their full name.
CREATE FUNCTION "hiring_account_slug"(account_name TEXT, account_kind "HiringAccountKind") RETURNS TEXT
LANGUAGE plpgsql AS $$
DECLARE
  base TEXT;
  candidate TEXT;
  n INT := 1;
BEGIN
  base := CASE WHEN account_kind = 'individual' THEN split_part(btrim(account_name), ' ', 1) ELSE account_name END;
  base := btrim(regexp_replace(lower(unaccent(base)), '[^a-z0-9]+', '-', 'g'), '-');
  base := btrim(left(base, 50), '-');
  IF base = '' THEN base := 'employer'; END IF;
  IF account_kind = 'individual' THEN
    LOOP
      candidate := base || '-' || substr(md5(random()::text), 1, 6);
      EXIT WHEN NOT EXISTS (SELECT 1 FROM "HiringAccount" WHERE "slug" = candidate);
    END LOOP;
    RETURN candidate;
  END IF;
  candidate := base;
  WHILE EXISTS (SELECT 1 FROM "HiringAccount" WHERE "slug" = candidate) LOOP
    n := n + 1;
    candidate := base || '-' || n;
  END LOOP;
  RETURN candidate;
END $$;

-- Accounts made before this migration, oldest first, one at a time so each sees the last.
DO $$
DECLARE
  account RECORD;
BEGIN
  FOR account IN SELECT "id", "name", "kind" FROM "HiringAccount" ORDER BY "id" LOOP
    UPDATE "HiringAccount" SET "slug" = "hiring_account_slug"(account."name", account."kind") WHERE "id" = account."id";
  END LOOP;
END $$;

-- CreateIndex
CREATE UNIQUE INDEX "HiringAccount_slug_key" ON "HiringAccount"("slug");

ALTER TABLE "HiringAccount" ADD CONSTRAINT "HiringAccount_slug_check"
  CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length("slug") <= 60);

-- New accounts get one unless they bring their own.
CREATE FUNCTION "HiringAccount_make_slug"() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."slug" = '' THEN
    NEW."slug" := "hiring_account_slug"(NEW."name", NEW."kind");
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "HiringAccount_make_slug" BEFORE INSERT ON "HiringAccount"
  FOR EACH ROW EXECUTE FUNCTION "HiringAccount_make_slug"();
