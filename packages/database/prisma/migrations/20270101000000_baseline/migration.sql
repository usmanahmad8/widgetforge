-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workspaces" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workspaces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memberships" (
    "workspace_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" VARCHAR(16) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "memberships_pkey" PRIMARY KEY ("workspace_id","user_id")
);

-- CreateTable
CREATE TABLE "widgets" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "type_id" VARCHAR(64) NOT NULL,
    "public_id" VARCHAR(40) NOT NULL,
    "delivery_id" VARCHAR(40) NOT NULL,
    "latest_version_number" INTEGER NOT NULL DEFAULT 0,
    "published_version_number" INTEGER,
    "allowed_domains" JSONB NOT NULL DEFAULT '[]',
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "widgets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "widget_drafts" (
    "widget_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "schema_version" INTEGER NOT NULL,
    "config" JSONB NOT NULL,
    "base_version_number" INTEGER,
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "widget_drafts_pkey" PRIMARY KEY ("widget_id")
);

-- CreateTable
CREATE TABLE "widget_versions" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "widget_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "type_id" VARCHAR(64) NOT NULL,
    "type_version" VARCHAR(32) NOT NULL,
    "schema_version" INTEGER NOT NULL,
    "runtime_mode" VARCHAR(24) NOT NULL,
    "manifest_version" INTEGER NOT NULL DEFAULT 1,
    "content_digest" CHAR(64) NOT NULL,
    "manifest_hash" CHAR(64) NOT NULL,
    "manifest" TEXT NOT NULL,
    "published_by" UUID NOT NULL,
    "published_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" VARCHAR(280),

    CONSTRAINT "widget_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assets" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "mime" VARCHAR(127) NOT NULL,
    "bytes" INTEGER NOT NULL,
    "storage_key" TEXT NOT NULL,
    "scan_status" VARCHAR(16) NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "widget_version_assets" (
    "workspace_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,

    CONSTRAINT "widget_version_assets_pkey" PRIMARY KEY ("version_id","asset_id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "actor_type" VARCHAR(16) NOT NULL,
    "actor_id" UUID NOT NULL,
    "action" VARCHAR(64) NOT NULL,
    "resource_type" VARCHAR(64) NOT NULL,
    "resource_id" UUID NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "request_id" VARCHAR(80) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "aggregate_type" VARCHAR(64) NOT NULL,
    "aggregate_id" UUID NOT NULL,
    "event_type" VARCHAR(64) NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(6),
    "dead_lettered_at" TIMESTAMPTZ(6),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "workspace_id" UUID NOT NULL,
    "principal_id" UUID NOT NULL,
    "key" VARCHAR(128) NOT NULL,
    "endpoint" VARCHAR(255) NOT NULL,
    "resolved_path" TEXT NOT NULL,
    "request_fingerprint" CHAR(64) NOT NULL,
    "status_code" INTEGER,
    "response_body" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6),

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("workspace_id","principal_id","key")
);

-- CreateIndex
CREATE INDEX "memberships_user_id_idx" ON "memberships"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "widgets_public_id_key" ON "widgets"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "widgets_delivery_id_key" ON "widgets"("delivery_id");

-- CreateIndex
CREATE UNIQUE INDEX "widgets_workspace_id_id_key" ON "widgets"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "widget_versions_widget_id_version_number_key" ON "widget_versions"("widget_id", "version_number");

-- CreateIndex
CREATE UNIQUE INDEX "widget_versions_workspace_id_id_key" ON "widget_versions"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "assets_workspace_id_sha256_key" ON "assets"("workspace_id", "sha256");

-- CreateIndex
CREATE UNIQUE INDEX "assets_workspace_id_id_key" ON "assets"("workspace_id", "id");

-- CreateIndex
CREATE INDEX "audit_logs_workspace_id_created_at_idx" ON "audit_logs"("workspace_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_resource_type_resource_id_created_at_idx" ON "audit_logs"("resource_type", "resource_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idempotency_keys_expires_at_idx" ON "idempotency_keys"("expires_at");

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "widgets" ADD CONSTRAINT "widgets_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "widgets" ADD CONSTRAINT "widgets_id_published_version_number_fkey" FOREIGN KEY ("id", "published_version_number") REFERENCES "widget_versions"("widget_id", "version_number") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "widget_drafts" ADD CONSTRAINT "widget_drafts_widget_id_fkey" FOREIGN KEY ("widget_id") REFERENCES "widgets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "widget_versions" ADD CONSTRAINT "widget_versions_workspace_id_widget_id_fkey" FOREIGN KEY ("workspace_id", "widget_id") REFERENCES "widgets"("workspace_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "widget_version_assets" ADD CONSTRAINT "widget_version_assets_workspace_id_version_id_fkey" FOREIGN KEY ("workspace_id", "version_id") REFERENCES "widget_versions"("workspace_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "widget_version_assets" ADD CONSTRAINT "widget_version_assets_workspace_id_asset_id_fkey" FOREIGN KEY ("workspace_id", "asset_id") REFERENCES "assets"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ============================================================================
-- Phase 0.2 reviewed raw SQL additions (reviewed baseline; do not edit after apply)
-- Prisma does not model CHECK constraints, partial indexes, triggers, or the direct
-- widget FK alongside the workspace-scoped composite FK.
-- ============================================================================

-- Direct widget FK for joins, alongside the composite tenant FK generated above.
ALTER TABLE "widget_versions"
  ADD CONSTRAINT "widget_versions_widget_id_fkey"
  FOREIGN KEY ("widget_id") REFERENCES "widgets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Identity boundary and widget invariants.
ALTER TABLE "memberships"
  ADD CONSTRAINT "memberships_role_check"
  CHECK ("role" IN ('owner', 'admin', 'editor', 'viewer'));

ALTER TABLE "widgets"
  ADD CONSTRAINT "widgets_name_length_check"
  CHECK (char_length(btrim("name")) BETWEEN 1 AND 120),
  ADD CONSTRAINT "widgets_type_id_check"
  CHECK ("type_id" ~ '^[a-z][a-z0-9-]{0,63}$'),
  ADD CONSTRAINT "widgets_public_id_check"
  CHECK ("public_id" ~ '^wf_[A-Z2-7]{26}$'),
  ADD CONSTRAINT "widgets_delivery_id_check"
  CHECK ("delivery_id" ~ '^wd_[A-Z2-7]{26}$'),
  ADD CONSTRAINT "widgets_latest_version_check"
  CHECK ("latest_version_number" >= 0),
  ADD CONSTRAINT "widgets_published_version_check"
  CHECK (
    "published_version_number" IS NULL
    OR (
      "published_version_number" >= 1
      AND "published_version_number" <= "latest_version_number"
    )
  ),
  ADD CONSTRAINT "widgets_allowed_domains_array_check"
  CHECK (jsonb_typeof("allowed_domains") = 'array');

-- Draft structural bounds and optimistic-concurrency revision invariant.
ALTER TABLE "widget_drafts"
  ADD CONSTRAINT "widget_drafts_revision_check"
  CHECK ("revision" >= 0),
  ADD CONSTRAINT "widget_drafts_schema_version_check"
  CHECK ("schema_version" >= 1),
  ADD CONSTRAINT "widget_drafts_base_version_check"
  CHECK ("base_version_number" IS NULL OR "base_version_number" >= 1),
  ADD CONSTRAINT "widget_drafts_config_object_check"
  CHECK (jsonb_typeof("config") = 'object'),
  ADD CONSTRAINT "widget_drafts_config_size_check"
  CHECK (pg_column_size("config") <= 262144);

-- Immutable version invariants (manifest cap: 320 KiB = 327680 UTF-8 bytes).
ALTER TABLE "widget_versions"
  ADD CONSTRAINT "widget_versions_version_number_check"
  CHECK ("version_number" >= 1),
  ADD CONSTRAINT "widget_versions_schema_version_check"
  CHECK ("schema_version" >= 1),
  ADD CONSTRAINT "widget_versions_manifest_version_check"
  CHECK ("manifest_version" >= 1),
  ADD CONSTRAINT "widget_versions_runtime_mode_check"
  CHECK ("runtime_mode" IN ('shadow-dom', 'sandboxed-iframe')),
  ADD CONSTRAINT "widget_versions_type_id_check"
  CHECK ("type_id" ~ '^[a-z][a-z0-9-]{0,63}$'),
  ADD CONSTRAINT "widget_versions_type_version_check"
  CHECK (char_length(btrim("type_version")) BETWEEN 1 AND 32),
  ADD CONSTRAINT "widget_versions_content_digest_check"
  CHECK ("content_digest" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "widget_versions_manifest_hash_check"
  CHECK ("manifest_hash" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "widget_versions_manifest_size_check"
  CHECK (octet_length("manifest") BETWEEN 1 AND 327680);

-- Asset eligibility invariants.
ALTER TABLE "assets"
  ADD CONSTRAINT "assets_sha256_check"
  CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "assets_kind_check"
  CHECK ("kind" IN ('image', 'icon', 'other')),
  ADD CONSTRAINT "assets_bytes_check"
  CHECK ("bytes" > 0),
  ADD CONSTRAINT "assets_mime_check"
  CHECK (char_length(btrim("mime")) > 0),
  ADD CONSTRAINT "assets_scan_status_check"
  CHECK ("scan_status" IN ('pending', 'clean', 'blocked'));

-- Audit log safety invariants.
ALTER TABLE "audit_logs"
  ADD CONSTRAINT "audit_logs_actor_type_check"
  CHECK ("actor_type" IN ('user', 'system')),
  ADD CONSTRAINT "audit_logs_action_check"
  CHECK (char_length(btrim("action")) > 0),
  ADD CONSTRAINT "audit_logs_resource_type_check"
  CHECK (char_length(btrim("resource_type")) > 0),
  ADD CONSTRAINT "audit_logs_metadata_object_check"
  CHECK (jsonb_typeof("metadata") = 'object'),
  ADD CONSTRAINT "audit_logs_request_id_check"
  CHECK (char_length(btrim("request_id")) > 0);

-- Outbox event invariants.
ALTER TABLE "outbox_events"
  ADD CONSTRAINT "outbox_events_aggregate_type_check"
  CHECK (char_length(btrim("aggregate_type")) > 0),
  ADD CONSTRAINT "outbox_events_event_type_check"
  CHECK (
    "event_type" IN (
      'widget.published',
      'widget.rolled_back',
      'widget.unpublished',
      'widget.deleted',
      'widget.restored',
      'widget.public_id_rotated',
      'widget.embed_domains_updated'
    )
  ),
  ADD CONSTRAINT "outbox_events_payload_object_check"
  CHECK (jsonb_typeof("payload") = 'object'),
  ADD CONSTRAINT "outbox_events_attempts_check"
  CHECK ("attempts" >= 0);

-- Idempotency scope, key format, fingerprint, and expiry invariants.
ALTER TABLE "idempotency_keys"
  ADD CONSTRAINT "idempotency_keys_key_check"
  CHECK ("key" ~ '^[!-~]{16,128}$'),
  ADD CONSTRAINT "idempotency_keys_endpoint_check"
  CHECK (char_length(btrim("endpoint")) > 0),
  ADD CONSTRAINT "idempotency_keys_resolved_path_check"
  CHECK (char_length(btrim("resolved_path")) > 0),
  ADD CONSTRAINT "idempotency_keys_fingerprint_check"
  CHECK ("request_fingerprint" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "idempotency_keys_status_code_check"
  CHECK ("status_code" IS NULL OR "status_code" BETWEEN 100 AND 599),
  ADD CONSTRAINT "idempotency_keys_completion_check"
  CHECK (("status_code" IS NULL) = ("completed_at" IS NULL)),
  ADD CONSTRAINT "idempotency_keys_expiry_check"
  CHECK ("expires_at" IS NULL OR ("completed_at" IS NOT NULL AND "expires_at" > "completed_at"));

-- Partial indexes required by the approved design.
CREATE INDEX "widgets_workspace_active_listing_idx"
  ON "widgets" ("workspace_id", "updated_at" DESC, "id")
  WHERE "deleted_at" IS NULL;

CREATE INDEX "outbox_events_claim_idx"
  ON "outbox_events" ("next_attempt_at")
  WHERE "processed_at" IS NULL AND "dead_lettered_at" IS NULL;

-- Defense in depth: widget versions are immutable after insert.
CREATE OR REPLACE FUNCTION "prevent_widget_version_update"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'widget_versions rows are immutable; UPDATE is not allowed'
    USING ERRCODE = '23000';
END;
$$;

CREATE TRIGGER "widget_versions_prevent_update"
  BEFORE UPDATE ON "widget_versions"
  FOR EACH ROW
  EXECUTE FUNCTION "prevent_widget_version_update"();

-- Defense in depth: audit logs are append-only (no UPDATE or DELETE).
CREATE OR REPLACE FUNCTION "prevent_audit_log_mutation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only; % is not allowed', TG_OP
    USING ERRCODE = '23000';
END;
$$;

CREATE TRIGGER "audit_logs_append_only"
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW
  EXECUTE FUNCTION "prevent_audit_log_mutation"();

