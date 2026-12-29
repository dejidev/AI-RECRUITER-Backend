-- Milestone 13: the audit log, a record of each staff action. Rows are never changed or
-- deleted: a trigger refuses it.

CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "actorId" UUID,
    "action" TEXT NOT NULL,
    "targetType" TEXT,
    "targetId" UUID,
    "reason" TEXT,
    "details" JSONB,
    "ipAddress" INET,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id"),
    -- Such as 'users.reset-two-step'.
    CONSTRAINT "AuditLog_action_check" CHECK ("action" ~ '^[a-z]+(\.[a-z-]+)+$' AND char_length("action") <= 100),
    -- A target is a kind of record and its id, or neither.
    CONSTRAINT "AuditLog_target_check" CHECK (
        ("targetType" IS NULL) = ("targetId" IS NULL)
        AND ("targetType" IS NULL OR "targetType" ~ '^[a-z][a-z-]{0,49}$')
    ),
    CONSTRAINT "AuditLog_reason_check" CHECK ("reason" IS NULL OR char_length("reason") BETWEEN 1 AND 1000),
    CONSTRAINT "AuditLog_details_check" CHECK ("details" IS NULL OR jsonb_typeof("details") = 'object')
);

CREATE INDEX "AuditLog_actorId_id_idx" ON "AuditLog"("actorId", "id");

CREATE INDEX "AuditLog_targetType_targetId_id_idx" ON "AuditLog"("targetType", "targetId", "id");

CREATE INDEX "AuditLog_action_id_idx" ON "AuditLog"("action", "id");

CREATE FUNCTION "AuditLog_refuse_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'The audit log is append-only: its rows can''t be changed or deleted'
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER "AuditLog_append_only"
    BEFORE UPDATE OR DELETE ON "AuditLog"
    FOR EACH ROW EXECUTE FUNCTION "AuditLog_refuse_change"();

CREATE TRIGGER "AuditLog_no_truncate"
    BEFORE TRUNCATE ON "AuditLog"
    FOR EACH STATEMENT EXECUTE FUNCTION "AuditLog_refuse_change"();
