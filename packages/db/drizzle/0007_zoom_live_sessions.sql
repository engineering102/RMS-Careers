-- Live-lecture attendance, Phase 1 (docs/plans/live-attendance-plan.md §5, approved as D-7 after Phase 0).
-- Additive: four new tables, five new nullable/defaulted columns, and batch_live_sessions.meeting_url becomes
-- nullable (still required for 'manual_link' sessions by bls_delivery_fields_chk). Existing rows default to
-- 'manual_link' and satisfy every new CHECK. No enum, no data rewrite.
CREATE TABLE IF NOT EXISTS "live_attendance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"occurrence_id" uuid NOT NULL,
	"student_id" integer NOT NULL,
	"batch_id" uuid NOT NULL,
	"minutes_attended" integer DEFAULT 0 NOT NULL,
	"first_join_at" timestamp with time zone,
	"last_leave_at" timestamp with time zone,
	"status" varchar(16) NOT NULL,
	"source" varchar(16) NOT NULL,
	"override_reason" text,
	"overridden_by_user_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "la_status_chk" CHECK ("status" IN ('present', 'absent', 'excused')),
	CONSTRAINT "la_source_chk" CHECK ("source" IN ('zoom', 'csv', 'manual')),
	CONSTRAINT "la_minutes_chk" CHECK ("minutes_attended" >= 0)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "live_session_occurrences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"live_session_id" uuid NOT NULL,
	"series_id" uuid NOT NULL,
	"class_date" date NOT NULL,
	"zoom_occurrence_id" text,
	"status" varchar(16) DEFAULT 'scheduled' NOT NULL,
	"threshold_percent" smallint,
	"synced_at" timestamp with time zone,
	"sync_error" varchar(64),
	CONSTRAINT "lso_status_chk" CHECK ("status" IN ('scheduled', 'cancelled', 'held', 'no_data')),
	CONSTRAINT "lso_threshold_chk" CHECK ("threshold_percent" IS NULL OR "threshold_percent" BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "live_session_registrants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"series_id" uuid NOT NULL,
	"student_id" integer NOT NULL,
	"batch_id" uuid NOT NULL,
	"zoom_registrant_id" text NOT NULL,
	"join_url" text NOT NULL,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	CONSTRAINT "lsr_status_chk" CHECK ("status" IN ('active', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "live_session_zoom_series" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"live_session_id" uuid NOT NULL,
	"zoom_meeting_id" text NOT NULL,
	"first_date" date NOT NULL,
	"last_date" date NOT NULL,
	"occurrence_count" smallint NOT NULL,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lszs_status_chk" CHECK ("status" IN ('active', 'finished', 'deleted')),
	CONSTRAINT "lszs_window_chk" CHECK ("last_date" >= "first_date" AND "occurrence_count" BETWEEN 1 AND 60)
);
--> statement-breakpoint
ALTER TABLE "batch_live_sessions" ALTER COLUMN "meeting_url" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "batch_live_sessions" ADD COLUMN IF NOT EXISTS "delivery_mode" varchar(16) DEFAULT 'manual_link' NOT NULL;--> statement-breakpoint
ALTER TABLE "batch_live_sessions" ADD COLUMN IF NOT EXISTS "zoom_host_user" text;--> statement-breakpoint
ALTER TABLE "batch_live_sessions" ADD COLUMN IF NOT EXISTS "attendance_threshold_percent" smallint DEFAULT 60 NOT NULL;--> statement-breakpoint
ALTER TABLE "batch_live_sessions" ADD COLUMN IF NOT EXISTS "zoom_sync_error" varchar(64);--> statement-breakpoint
ALTER TABLE "batch_live_sessions" ADD COLUMN IF NOT EXISTS "zoom_synced_at" timestamp with time zone;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "batch_live_sessions" ADD CONSTRAINT "bls_delivery_mode_chk" CHECK ("delivery_mode" IN ('manual_link', 'zoom_managed'));
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "batch_live_sessions" ADD CONSTRAINT "bls_delivery_fields_chk" CHECK (("delivery_mode" = 'manual_link' AND "meeting_url" IS NOT NULL) OR ("delivery_mode" = 'zoom_managed' AND "zoom_host_user" IS NOT NULL));
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "batch_live_sessions" ADD CONSTRAINT "bls_threshold_chk" CHECK ("attendance_threshold_percent" BETWEEN 1 AND 100);
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "live_attendance" ADD CONSTRAINT "live_attendance_occurrence_id_live_session_occurrences_id_fk" FOREIGN KEY ("occurrence_id") REFERENCES "public"."live_session_occurrences"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "live_attendance" ADD CONSTRAINT "live_attendance_student_id_students_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."students"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "live_attendance" ADD CONSTRAINT "live_attendance_batch_id_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."batches"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "live_attendance" ADD CONSTRAINT "live_attendance_overridden_by_user_id_users_id_fk" FOREIGN KEY ("overridden_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "live_session_occurrences" ADD CONSTRAINT "live_session_occurrences_live_session_id_batch_live_sessions_id_fk" FOREIGN KEY ("live_session_id") REFERENCES "public"."batch_live_sessions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "live_session_occurrences" ADD CONSTRAINT "live_session_occurrences_series_id_live_session_zoom_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."live_session_zoom_series"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "live_session_registrants" ADD CONSTRAINT "live_session_registrants_series_id_live_session_zoom_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."live_session_zoom_series"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "live_session_registrants" ADD CONSTRAINT "live_session_registrants_student_id_students_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."students"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "live_session_registrants" ADD CONSTRAINT "live_session_registrants_batch_id_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."batches"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "live_session_zoom_series" ADD CONSTRAINT "live_session_zoom_series_live_session_id_batch_live_sessions_id_fk" FOREIGN KEY ("live_session_id") REFERENCES "public"."batch_live_sessions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "live_attendance_occurrence_student_uq" ON "live_attendance" USING btree ("occurrence_id","student_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "live_attendance_student_batch_idx" ON "live_attendance" USING btree ("student_id","batch_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "live_session_occurrences_session_date_uq" ON "live_session_occurrences" USING btree ("live_session_id","class_date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "live_session_occurrences_series_idx" ON "live_session_occurrences" USING btree ("series_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "live_session_registrants_series_student_uq" ON "live_session_registrants" USING btree ("series_id","student_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "live_session_registrants_student_idx" ON "live_session_registrants" USING btree ("student_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "live_session_zoom_series_meeting_uq" ON "live_session_zoom_series" USING btree ("zoom_meeting_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "live_session_zoom_series_session_idx" ON "live_session_zoom_series" USING btree ("live_session_id");