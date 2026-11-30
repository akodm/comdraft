ALTER TABLE "comdraft"."post" ADD COLUMN "author_display" text DEFAULT 'name' NOT NULL;--> statement-breakpoint
ALTER TABLE "comdraft"."post" ADD COLUMN "author_nickname" text;--> statement-breakpoint
ALTER TABLE "comdraft"."post" ADD COLUMN "show_author_profile" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "comdraft"."post" ADD CONSTRAINT "post_author_display_check" CHECK ("comdraft"."post"."author_display" in ('name', 'login', 'nickname'));--> statement-breakpoint
ALTER TABLE "comdraft"."post" ADD CONSTRAINT "post_author_nickname_check" CHECK (("comdraft"."post"."author_display" = 'nickname') = ("comdraft"."post"."author_nickname" is not null));