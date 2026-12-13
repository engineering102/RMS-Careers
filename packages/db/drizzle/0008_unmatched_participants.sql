CREATE TABLE IF NOT EXISTS "live_unmatched_participants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"occurrence_id" uuid NOT NULL,
	"participant_key" text NOT NULL,
	"display_name" text NOT NULL,
	"email" text,
	"minutes" integer DEFAULT 0 NOT NULL,
	"first_join_at" timestamp with time zone,
	"last_leave_at" timestamp with time zone,
	"source" varchar(16) NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"assigned_student_id" integer,
	"resolved_by_user_id" uuid,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lup_status_chk" CHECK ("status" IN ('pending', 'assigned', 'ignored')),
	CONSTRAINT "lup_source_chk" CHECK ("source" IN ('zoom', 'csv')),
	CONSTRAINT "lup_minutes_chk" CHECK ("minutes" >= 0)
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "live_unmatched_participants" ADD CONSTRAINT "live_unmatched_participants_occurrence_id_live_session_occurrences_id_fk" FOREIGN KEY ("occurrence_id") REFERENCES "public"."live_session_occurrences"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "live_unmatched_participants" ADD CONSTRAINT "live_unmatched_participants_assigned_student_id_students_id_fk" FOREIGN KEY ("assigned_student_id") REFERENCES "public"."students"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "live_unmatched_participants" ADD CONSTRAINT "live_unmatched_participants_resolved_by_user_id_users_id_fk" FOREIGN KEY ("resolved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "live_unmatched_occurrence_key_uq" ON "live_unmatched_participants" USING btree ("occurrence_id","participant_key");