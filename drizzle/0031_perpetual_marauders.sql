CREATE TABLE "comdraft"."comlog_project" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"repository_id" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"intro" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'in_progress' NOT NULL,
	"tech_stack" text[] DEFAULT '{}' NOT NULL,
	"removed_tech" text[] DEFAULT '{}' NOT NULL,
	"cover_image_id" text,
	"show_github_link" boolean DEFAULT true NOT NULL,
	"demo_url" text,
	"visibility" text DEFAULT 'public' NOT NULL,
	"author_display" text DEFAULT 'name' NOT NULL,
	"author_nickname" text,
	"show_author_profile" boolean DEFAULT true NOT NULL,
	"author_set_at" timestamp (3) with time zone,
	"banned_at" timestamp (3) with time zone,
	"ban_reason" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comlog_project_user_repository_unique" UNIQUE("user_id","repository_id"),
	CONSTRAINT "comlog_project_status_check" CHECK ("comdraft"."comlog_project"."status" in ('in_progress', 'completed')),
	CONSTRAINT "comlog_project_visibility_check" CHECK ("comdraft"."comlog_project"."visibility" in ('public', 'unlisted', 'private')),
	CONSTRAINT "comlog_project_author_display_check" CHECK ("comdraft"."comlog_project"."author_display" in ('name', 'login', 'nickname')),
	CONSTRAINT "comlog_project_author_nickname_check" CHECK (("comdraft"."comlog_project"."author_display" = 'nickname') = ("comdraft"."comlog_project"."author_nickname" is not null))
);
--> statement-breakpoint
ALTER TABLE "comdraft"."post" DROP CONSTRAINT "post_visibility_check";--> statement-breakpoint
ALTER TABLE "comdraft"."repository_excluded_commit" DROP CONSTRAINT "repository_excluded_commit_reason_check";--> statement-breakpoint
DROP INDEX "comdraft"."draft_prompt_user_trigger_unique";--> statement-breakpoint
ALTER TABLE "comdraft"."draft" ADD COLUMN "kind" text DEFAULT 'post' NOT NULL;--> statement-breakpoint
ALTER TABLE "comdraft"."draft" ADD COLUMN "paired_draft_id" text;--> statement-breakpoint
ALTER TABLE "comdraft"."draft_prompt" ADD COLUMN "draft_kind" text DEFAULT 'post' NOT NULL;--> statement-breakpoint
ALTER TABLE "comdraft"."draft_prompt" ADD COLUMN "boundary_claimed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "comdraft"."draft_prompt" ADD COLUMN "backlog_recorded_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "comdraft"."post" ADD COLUMN "kind" text DEFAULT 'post' NOT NULL;--> statement-breakpoint
ALTER TABLE "comdraft"."comlog_project" ADD CONSTRAINT "comlog_project_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "comdraft"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comdraft"."comlog_project" ADD CONSTRAINT "comlog_project_cover_image_id_image_id_fk" FOREIGN KEY ("cover_image_id") REFERENCES "comdraft"."image"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comdraft"."comlog_project" ADD CONSTRAINT "comlog_project_user_repository_fk" FOREIGN KEY ("user_id","repository_id") REFERENCES "comdraft"."user_repository"("user_id","repository_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comdraft"."draft" ADD CONSTRAINT "draft_paired_draft_id_draft_id_fk" FOREIGN KEY ("paired_draft_id") REFERENCES "comdraft"."draft"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "draft_prompt_user_trigger_kind_unique" ON "comdraft"."draft_prompt" USING btree ("user_id","trigger_sha","draft_kind") WHERE "comdraft"."draft_prompt"."trigger_sha" is not null;--> statement-breakpoint
ALTER TABLE "comdraft"."draft" ADD CONSTRAINT "draft_kind_check" CHECK ("comdraft"."draft"."kind" in ('post', 'comlog'));--> statement-breakpoint
ALTER TABLE "comdraft"."draft_prompt" ADD CONSTRAINT "draft_prompt_draft_kind_check" CHECK ("comdraft"."draft_prompt"."draft_kind" in ('post', 'comlog'));--> statement-breakpoint
ALTER TABLE "comdraft"."post" ADD CONSTRAINT "post_private_kind_check" CHECK ("comdraft"."post"."visibility" <> 'private' or "comdraft"."post"."kind" = 'comlog');--> statement-breakpoint
ALTER TABLE "comdraft"."post" ADD CONSTRAINT "post_kind_check" CHECK ("comdraft"."post"."kind" in ('post', 'comlog'));--> statement-breakpoint
ALTER TABLE "comdraft"."post" ADD CONSTRAINT "post_visibility_check" CHECK ("comdraft"."post"."visibility" in ('public', 'unlisted', 'private'));--> statement-breakpoint
ALTER TABLE "comdraft"."repository_excluded_commit" ADD CONSTRAINT "repository_excluded_commit_reason_check" CHECK ("comdraft"."repository_excluded_commit"."reason" in ('user', 'force_push', 'backlog'));