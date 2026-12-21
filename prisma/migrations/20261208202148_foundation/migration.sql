-- Stable human request IDs: IS-REQ-0001, IS-REQ-0002, ... (never reused; grows past 9999 without truncating).
CREATE SEQUENCE "request_ref_seq" START 1;

CREATE FUNCTION next_request_ref() RETURNS text
LANGUAGE plpgsql VOLATILE AS $$
DECLARE n bigint := nextval('request_ref_seq');
BEGIN
  RETURN 'IS-REQ-' || CASE WHEN n < 10000 THEN lpad(n::text, 4, '0') ELSE n::text END;
END;
$$;

-- CreateEnum
CREATE TYPE "RequestType" AS ENUM ('new', 'scope_change', 'reprioritization');

-- CreateEnum
CREATE TYPE "TimingKind" AS ENUM ('none', 'unknown', 'quarter', 'date');

-- CreateEnum
CREATE TYPE "RequestStatus" AS ENUM ('draft', 'submitted', 'in_triage', 'needs_info', 'approved', 'planned', 'in_progress', 'delivered', 'rejected', 'duplicate', 'archived');

-- CreateEnum
CREATE TYPE "RequestSource" AS ENUM ('portal', 'legacy');

-- CreateEnum
CREATE TYPE "RelationMethod" AS ENUM ('search', 'ai', 'ticket_link', 'legacy');

-- CreateEnum
CREATE TYPE "RelationStatus" AS ENUM ('suggested', 'confirmed_duplicate', 'confirmed_related', 'dismissed');

-- CreateEnum
CREATE TYPE "CommentVisibility" AS ENUM ('internal', 'requester');

-- CreateEnum
CREATE TYPE "InsightKind" AS ENUM ('summary', 'gaps', 'related');

-- CreateTable
CREATE TABLE "picklist_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "list" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "description" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "sort" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "picklist_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "planning_cycles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "label" TEXT NOT NULL,
    "cutoff_date" DATE NOT NULL,
    "quarter_start" DATE NOT NULL,
    "quarter_end" DATE NOT NULL,
    "is_open" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "planning_cycles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ref_code" TEXT NOT NULL DEFAULT next_request_ref(),
    "title" TEXT,
    "type" "RequestType" NOT NULL,
    "existing_work_ref" TEXT,
    "existing_work_unknown" BOOLEAN NOT NULL DEFAULT false,
    "business_unit_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "region_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "problem" TEXT,
    "desired_outcome" TEXT,
    "expected_benefit" TEXT,
    "private_fields" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "function_id" UUID,
    "timing_kind" "TimingKind" NOT NULL,
    "target_cycle_id" UUID,
    "target_date" DATE,
    "timing_reason" TEXT,
    "requester_id" UUID NOT NULL,
    "submitted_at" TIMESTAMPTZ(3),
    "status" "RequestStatus" NOT NULL DEFAULT 'draft',
    "confirmed_function_id" UUID,
    "assigned_pm_id" UUID,
    "public_summary" TEXT,
    "is_published" BOOLEAN NOT NULL DEFAULT false,
    "published_at" TIMESTAMPTZ(3),
    "published_by" UUID,
    "planned_cycle_id" UUID,
    "ticket_keys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "decision_reason" TEXT,
    "duplicate_of_id" UUID,
    "vote_count" INTEGER NOT NULL DEFAULT 0,
    "source" "RequestSource" NOT NULL DEFAULT 'portal',
    "legacy_id" TEXT,
    "legacy_payload" JSONB,
    "schema_version" INTEGER NOT NULL DEFAULT 2,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "search_tsv" tsvector GENERATED ALWAYS AS (
        setweight(to_tsvector('english'::regconfig, coalesce("title", '')), 'A') ||
        setweight(to_tsvector('english'::regconfig, coalesce("public_summary", '')), 'A') ||
        setweight(to_tsvector('english'::regconfig,
            coalesce("problem", '') || ' ' || coalesce("desired_outcome", '') || ' ' || coalesce("expected_benefit", '')), 'B')
    ) STORED,
    "public_search_tsv" tsvector GENERATED ALWAYS AS (
        setweight(to_tsvector('english'::regconfig, coalesce("title", '')), 'A') ||
        setweight(to_tsvector('english'::regconfig, coalesce("public_summary", '')), 'A') ||
        setweight(to_tsvector('english'::regconfig,
            CASE WHEN 'problem' = ANY("private_fields") THEN '' ELSE coalesce("problem", '') END || ' ' ||
            CASE WHEN 'desired_outcome' = ANY("private_fields") THEN '' ELSE coalesce("desired_outcome", '') END || ' ' ||
            CASE WHEN 'expected_benefit' = ANY("private_fields") THEN '' ELSE coalesce("expected_benefit", '') END), 'B')
    ) STORED,

    CONSTRAINT "requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "request_details" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "request_id" UUID NOT NULL,
    "current_state" TEXT,
    "in_scope" TEXT,
    "out_of_scope" TEXT,
    "risk_if_not_done" TEXT,
    "impl_risks" TEXT,
    "system_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "tmo_item_id" UUID,
    "tmo_other" TEXT,
    "sponsor_email" TEXT,
    "workstream_lead_email" TEXT,
    "showstopper_category_id" UUID,
    "showstopper_justification" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "request_details_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "request_original" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "request_id" UUID NOT NULL,
    "answers" JSONB NOT NULL,
    "submitted_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "request_original_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "request_teams" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "request_id" UUID NOT NULL,
    "team" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "informed" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "request_teams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "request_metrics" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "request_id" UUID NOT NULL,
    "metric" TEXT NOT NULL,
    "baseline" TEXT,
    "target" TEXT,
    "target_date" DATE,

    CONSTRAINT "request_metrics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "request_impacts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "request_id" UUID NOT NULL,
    "value" DECIMAL(14,2) NOT NULL,
    "unit" TEXT NOT NULL,
    "period" TEXT,
    "assumption" TEXT,

    CONSTRAINT "request_impacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "votes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "request_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "votes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_insights" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "request_id" UUID NOT NULL,
    "kind" "InsightKind" NOT NULL,
    "payload" JSONB NOT NULL,
    "model" TEXT NOT NULL,
    "prompt_version" TEXT NOT NULL,
    "input_hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ai_insights_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "request_relations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "request_id" UUID NOT NULL,
    "related_id" UUID NOT NULL,
    "score" DOUBLE PRECISION,
    "method" "RelationMethod" NOT NULL,
    "reason" TEXT,
    "status" "RelationStatus" NOT NULL DEFAULT 'suggested',
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "request_relations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "status_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "request_id" UUID NOT NULL,
    "from_status" "RequestStatus",
    "to_status" "RequestStatus" NOT NULL,
    "actor_id" UUID,
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "status_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "field_changes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "request_id" UUID NOT NULL,
    "field" TEXT NOT NULL,
    "old_value" JSONB,
    "new_value" JSONB,
    "actor_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "field_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "request_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "visibility" "CommentVisibility" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "picklist_items_list_is_active_sort_idx" ON "picklist_items"("list", "is_active", "sort");

-- CreateIndex
CREATE UNIQUE INDEX "picklist_items_list_label_key" ON "picklist_items"("list", "label");

-- CreateIndex
CREATE UNIQUE INDEX "planning_cycles_label_key" ON "planning_cycles"("label");

-- CreateIndex
CREATE UNIQUE INDEX "requests_ref_code_key" ON "requests"("ref_code");

-- CreateIndex
CREATE UNIQUE INDEX "requests_legacy_id_key" ON "requests"("legacy_id");

-- CreateIndex
CREATE INDEX "requests_status_created_at_idx" ON "requests"("status", "created_at");

-- CreateIndex
CREATE INDEX "requests_is_published_status_idx" ON "requests"("is_published", "status");

-- CreateIndex
CREATE INDEX "requests_requester_id_idx" ON "requests"("requester_id");

-- CreateIndex
CREATE INDEX "requests_assigned_pm_id_idx" ON "requests"("assigned_pm_id");

-- CreateIndex
CREATE INDEX "requests_title_trgm_idx" ON "requests" USING GIN ("title" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "request_details_request_id_key" ON "request_details"("request_id");

-- CreateIndex
CREATE UNIQUE INDEX "request_original_request_id_key" ON "request_original"("request_id");

-- CreateIndex
CREATE INDEX "request_teams_request_id_idx" ON "request_teams"("request_id");

-- CreateIndex
CREATE INDEX "request_metrics_request_id_idx" ON "request_metrics"("request_id");

-- CreateIndex
CREATE INDEX "request_impacts_request_id_idx" ON "request_impacts"("request_id");

-- CreateIndex
CREATE INDEX "votes_user_id_idx" ON "votes"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "votes_request_id_user_id_key" ON "votes"("request_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_insights_request_id_kind_key" ON "ai_insights"("request_id", "kind");

-- CreateIndex
CREATE INDEX "request_relations_related_id_idx" ON "request_relations"("related_id");

-- CreateIndex
CREATE INDEX "request_relations_status_idx" ON "request_relations"("status");

-- CreateIndex
CREATE UNIQUE INDEX "request_relations_request_id_related_id_key" ON "request_relations"("request_id", "related_id");

-- CreateIndex
CREATE INDEX "status_events_request_id_created_at_idx" ON "status_events"("request_id", "created_at");

-- CreateIndex
CREATE INDEX "field_changes_request_id_created_at_idx" ON "field_changes"("request_id", "created_at");

-- CreateIndex
CREATE INDEX "comments_request_id_created_at_idx" ON "comments"("request_id", "created_at");

-- AddForeignKey
ALTER TABLE "requests" ADD CONSTRAINT "requests_function_id_fkey" FOREIGN KEY ("function_id") REFERENCES "picklist_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requests" ADD CONSTRAINT "requests_confirmed_function_id_fkey" FOREIGN KEY ("confirmed_function_id") REFERENCES "picklist_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requests" ADD CONSTRAINT "requests_target_cycle_id_fkey" FOREIGN KEY ("target_cycle_id") REFERENCES "planning_cycles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requests" ADD CONSTRAINT "requests_planned_cycle_id_fkey" FOREIGN KEY ("planned_cycle_id") REFERENCES "planning_cycles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requests" ADD CONSTRAINT "requests_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requests" ADD CONSTRAINT "requests_assigned_pm_id_fkey" FOREIGN KEY ("assigned_pm_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requests" ADD CONSTRAINT "requests_published_by_fkey" FOREIGN KEY ("published_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requests" ADD CONSTRAINT "requests_duplicate_of_id_fkey" FOREIGN KEY ("duplicate_of_id") REFERENCES "requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_details" ADD CONSTRAINT "request_details_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_details" ADD CONSTRAINT "request_details_tmo_item_id_fkey" FOREIGN KEY ("tmo_item_id") REFERENCES "picklist_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_details" ADD CONSTRAINT "request_details_showstopper_category_id_fkey" FOREIGN KEY ("showstopper_category_id") REFERENCES "picklist_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_original" ADD CONSTRAINT "request_original_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_teams" ADD CONSTRAINT "request_teams_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_metrics" ADD CONSTRAINT "request_metrics_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_impacts" ADD CONSTRAINT "request_impacts_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "votes" ADD CONSTRAINT "votes_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "votes" ADD CONSTRAINT "votes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_insights" ADD CONSTRAINT "ai_insights_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_relations" ADD CONSTRAINT "request_relations_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_relations" ADD CONSTRAINT "request_relations_related_id_fkey" FOREIGN KEY ("related_id") REFERENCES "requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_relations" ADD CONSTRAINT "request_relations_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "status_events" ADD CONSTRAINT "status_events_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "status_events" ADD CONSTRAINT "status_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "field_changes" ADD CONSTRAINT "field_changes_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "field_changes" ADD CONSTRAINT "field_changes_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Full-text search indexes (PM search and Employee search over non-private text).
CREATE INDEX "requests_search_tsv_idx" ON "requests" USING GIN ("search_tsv");
CREATE INDEX "requests_public_search_tsv_idx" ON "requests" USING GIN ("public_search_tsv");

-- Keep requests.vote_count equal to the number of vote rows, whatever writes the votes.
CREATE FUNCTION sync_request_vote_count() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE "requests" SET "vote_count" = "vote_count" + 1 WHERE "id" = NEW."request_id";
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE "requests" SET "vote_count" = GREATEST("vote_count" - 1, 0) WHERE "id" = OLD."request_id";
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER "votes_sync_vote_count"
AFTER INSERT OR DELETE ON "votes"
FOR EACH ROW EXECUTE FUNCTION sync_request_vote_count();
