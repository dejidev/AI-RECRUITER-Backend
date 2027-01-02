-- Milestone 20: two accounts with the same name created at the same moment both saw the same
-- free slug, and one failed on the unique index. Now each waits for the other: a lock per
-- name, held until the transaction ends, so the second sees the first's slug and takes the
-- next number.

CREATE OR REPLACE FUNCTION "hiring_account_slug"(account_name TEXT, account_kind "HiringAccountKind") RETURNS TEXT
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
  -- One account with this base at a time, until its transaction ends.
  PERFORM pg_advisory_xact_lock(hashtext('HiringAccount.slug:' || base));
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
