CREATE TABLE "comdraft"."post_translation_job" (
	"id" text PRIMARY KEY NOT NULL,
	"post_id" text NOT NULL,
	"user_id" text NOT NULL,
	"source_locale" text NOT NULL,
	"target_locale" text NOT NULL,
	"source_updated_at" timestamp (3) with time zone NOT NULL,
	"source" jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"error_code" text,
	"model" text DEFAULT 'sonnet' NOT NULL,
	"used_tokens" integer DEFAULT 0 NOT NULL,
	"used_cost" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp (3) with time zone,
	"finished_at" timestamp (3) with time zone,
	CONSTRAINT "post_translation_job_locale_check" CHECK ("comdraft"."post_translation_job"."source_locale" in ('ko', 'en') and "comdraft"."post_translation_job"."target_locale" in ('ko', 'en') and "comdraft"."post_translation_job"."source_locale" <> "comdraft"."post_translation_job"."target_locale"),
	CONSTRAINT "post_translation_job_status_check" CHECK ("comdraft"."post_translation_job"."status" in ('queued', 'running', 'completed', 'failed')),
	CONSTRAINT "post_translation_job_model_check" CHECK ("comdraft"."post_translation_job"."model" = 'sonnet')
);
--> statement-breakpoint
ALTER TABLE "comdraft"."post_translation" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "comdraft"."post_translation_job" ADD CONSTRAINT "post_translation_job_post_id_post_id_fk" FOREIGN KEY ("post_id") REFERENCES "comdraft"."post"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comdraft"."post_translation_job" ADD CONSTRAINT "post_translation_job_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "comdraft"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "post_translation_job_active_unique" ON "comdraft"."post_translation_job" USING btree ("post_id","target_locale") WHERE "comdraft"."post_translation_job"."status" in ('queued', 'running');--> statement-breakpoint
CREATE INDEX "post_translation_job_user_created_idx" ON "comdraft"."post_translation_job" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "post_translation_job_post_created_idx" ON "comdraft"."post_translation_job" USING btree ("post_id","created_at");--> statement-breakpoint
CREATE POLICY "post_translation_read" ON "comdraft"."post_translation" AS PERMISSIVE FOR SELECT TO public USING (true);--> statement-breakpoint
CREATE POLICY "post_translation_machine_insert" ON "comdraft"."post_translation" AS PERMISSIVE FOR INSERT TO public WITH CHECK (origin = 'machine' and source_updated_at is not null and exists (
  select 1 from "comdraft"."post_translation_job" j
  where j.post_id = post_translation.post_id
    and j.target_locale = post_translation.locale
    and j.status = 'running'
));--> statement-breakpoint
CREATE POLICY "post_translation_machine_update" ON "comdraft"."post_translation" AS PERMISSIVE FOR UPDATE TO public USING (origin = 'machine') WITH CHECK (origin = 'machine' and source_updated_at is not null and exists (
  select 1 from "comdraft"."post_translation_job" j
  where j.post_id = post_translation.post_id
    and j.target_locale = post_translation.locale
    and j.status = 'running'
));