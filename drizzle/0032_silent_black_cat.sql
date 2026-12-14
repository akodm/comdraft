CREATE TABLE "comdraft"."post_translation" (
	"post_id" text NOT NULL,
	"locale" text NOT NULL,
	"title" text NOT NULL,
	"slug" text NOT NULL,
	"excerpt" text NOT NULL,
	"content" jsonb NOT NULL,
	"origin" text NOT NULL,
	"source_updated_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "post_translation_post_id_locale_pk" PRIMARY KEY("post_id","locale"),
	CONSTRAINT "post_translation_locale_check" CHECK ("comdraft"."post_translation"."locale" in ('ko', 'en')),
	CONSTRAINT "post_translation_origin_check" CHECK ("comdraft"."post_translation"."origin" in ('original', 'machine')),
	CONSTRAINT "post_translation_source_updated_check" CHECK (("comdraft"."post_translation"."origin" = 'original') = ("comdraft"."post_translation"."source_updated_at" is null))
);
--> statement-breakpoint
ALTER TABLE "comdraft"."post" ALTER COLUMN "title" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "comdraft"."post" ALTER COLUMN "slug" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "comdraft"."post" ALTER COLUMN "excerpt" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "comdraft"."post" ALTER COLUMN "content" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "comdraft"."post_translation" ADD CONSTRAINT "post_translation_post_id_post_id_fk" FOREIGN KEY ("post_id") REFERENCES "comdraft"."post"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "post_translation_original_unique" ON "comdraft"."post_translation" USING btree ("post_id") WHERE "comdraft"."post_translation"."origin" = 'original';--> statement-breakpoint
-- 기존 게시글을 모두 원문 행으로 복사 (옛 칸은 지우지 않음, 2단계에서 삭제)
INSERT INTO "comdraft"."post_translation" ("post_id", "locale", "title", "slug", "excerpt", "content", "origin", "created_at", "updated_at")
SELECT "id", "locale", "title", "slug", "excerpt", "content", 'original', "published_at", "updated_at" FROM "comdraft"."post";
