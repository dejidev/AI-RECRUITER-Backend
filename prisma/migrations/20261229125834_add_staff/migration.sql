-- Milestone 13: staff roles and profiles. Staff are users with kind = 'staff'.

-- A named list of permission names (src/lib/permissions.ts), such as 'users.manage'.
CREATE TABLE "StaffRole" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "permissions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "StaffRole_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StaffRole_name_check" CHECK ("name" = btrim("name") AND char_length("name") BETWEEN 1 AND 60),
    CONSTRAINT "StaffRole_description_check" CHECK (char_length("description") <= 500),
    -- Present, without empty entries, each shaped like 'area.action'.
    CONSTRAINT "StaffRole_permissions_check" CHECK (
        "permissions" IS NOT NULL
        AND cardinality("permissions") <= 100
        AND array_position("permissions", NULL) IS NULL
        AND array_position("permissions", '') IS NULL
        AND array_to_string("permissions", ',') ~ '^([a-z]+\.[a-z-]+(,|$))*$'
    )
);

-- One per staff user. Super admins have every permission; everyone else has a role.
CREATE TABLE "StaffProfile" (
    "userId" UUID NOT NULL,
    "superAdmin" BOOLEAN NOT NULL DEFAULT false,
    "roleId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "StaffProfile_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "StaffProfile_role_check" CHECK ("superAdmin" OR "roleId" IS NOT NULL)
);

CREATE UNIQUE INDEX "StaffRole_name_key" ON "StaffRole"("name");

CREATE INDEX "StaffProfile_roleId_idx" ON "StaffProfile"("roleId");

ALTER TABLE "StaffProfile" ADD CONSTRAINT "StaffProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A role in use can't be deleted.
ALTER TABLE "StaffProfile" ADD CONSTRAINT "StaffProfile_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "StaffRole"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
