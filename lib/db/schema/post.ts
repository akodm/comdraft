import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  jsonb,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { comdraftSchema } from '@/lib/db/pg-schema';
import type { Locale } from '@/lib/i18n/config';
import type { DraftKind } from '@/lib/studio/options';
import type { AuthorDisplayMode } from '@/lib/posts/author-display';
import { user } from '@/lib/db/schema/auth';
import { draft } from '@/lib/db/schema/draft';

/**
 * 게시글 테이블
 *
 * - post: 초안을 게시한 결과물 (게시할 때의 본문 스냅샷)
 *   → 초안마다 하나만 있고(draft_id unique), 다시 게시하면 같은 행을 갱신함
 *   → 초안이나 작성자가 삭제되면 함께 삭제됨
 *   → 문제 있는 글은 검수가 임시 조치(banned_at)해 공개 화면에서 내용을 숨김
 */

// 게시글 공개 범위 ('공개' | '일부 공개' | '비공개', 비공개는 comlog 종류에만 허용)
export const POST_VISIBILITIES = ['public', 'unlisted', 'private'] as const;
export type PostVisibility = (typeof POST_VISIBILITIES)[number];

// 일반 게시글 게시 창과 서버 검증이 받는 공개 범위 (private 제외)
export const REGULAR_POST_VISIBILITIES = ['public', 'unlisted'] as const;
export type RegularPostVisibility = (typeof REGULAR_POST_VISIBILITIES)[number];

export const post = comdraftSchema.table(
  'post',
  {
    id: text('id').primaryKey(),
    draftId: text('draft_id')
      .notNull()
      .unique()
      .references(() => draft.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    // 옛 원문 칸 (제목, slug, 요약, 본문 스냅샷): 언어별 본문은 post_translation 으로 옮김
    // 1단계 동안 이전 배포로 되돌려도 깨지지 않게 게시 액션이 원문 값을 같이 쓰기만 하고 읽지 않음, 2단계에서 삭제
    title: text('title'),
    slug: text('slug'),
    excerpt: text('excerpt'),
    content: jsonb('content'),
    visibility: text('visibility').$type<PostVisibility>().notNull(),
    // 글 종류 (게시할 때 초안의 종류를 복사)
    kind: text('kind').$type<DraftKind>().default('post').notNull(),
    // 원문 언어 (게시할 때의 화면 언어, lib/i18n/config.ts 의 LOCALES). 원문 행(post_translation.origin = 'original')의 언어와 같음
    // 2단계에서 source_locale 로 이름을 바꿈
    locale: text('locale').$type<Locale>().notNull(),
    // 기술 태그 (게시할 때 초안 태그를 복사, 나중 목록 필터와 SEO 용으로 지금은 수집만)
    tags: text('tags').array().default([]).notNull(),
    // 처음 게시한 시각 (피드 정렬 기준, 다시 게시해도 바뀌지 않음)
    publishedAt: timestamp('published_at', { withTimezone: true, precision: 3 })
      .defaultNow()
      .notNull(),
    // 마지막으로 다시 게시한 시각 (다시 게시할 때 명시적으로 설정)
    // 지켜야 할 규칙: 이 값은 원문 행(post_translation)과 같은 트랜잭션에서만 올린다.
    // 보정 SQL(scripts/post-translation-backfill.sql)이 "원문 행이 이 값보다 오래됨"을 옛 코드가 쓴 흔적으로 보고 옛 칸으로 덮기 때문
    // (번역 완료 등 다른 이유로 이 값만 올리면 보정 SQL 이 최신 원문을 옛 값으로 덮을 수 있음)
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 })
      .defaultNow()
      .notNull(),
    // 임시 조치한 시각 (null 이면 정상). 조치된 글은 목록·사이트맵에서 빠지고 상세에는 안내만 보임
    // 다시 게시해도 유지되며, 검수 API(unban)로만 해제
    bannedAt: timestamp('banned_at', { withTimezone: true, precision: 3 }),
    // 조치 사유 (내부 기록용, 화면에 보이지 않음)
    banReason: text('ban_reason'),
    // 작성자 표시 방식 (게시할 때 고름, 기존 글은 GitHub 이름)
    authorDisplay: text('author_display')
      .$type<AuthorDisplayMode>()
      .default('name')
      .notNull(),
    // author_display 가 'nickname' 일 때만 값이 있는 별명
    authorNickname: text('author_nickname'),
    // GitHub 프로필 사진과 프로필 링크를 보일지
    showAuthorProfile: boolean('show_author_profile').default(true).notNull(),
  },
  (table) => [
    // 공개 피드 커서 조회: 공개 글만 게시 최신순
    index('post_public_published_idx')
      .on(table.publishedAt.desc(), table.id.desc())
      .where(sql`${table.visibility} = 'public'`),
    // 나중 태그 필터용 (tags @> '{nextjs}')
    index('post_tags_idx').using('gin', table.tags),
    check(
      'post_visibility_check',
      sql`${table.visibility} in ('public', 'unlisted', 'private')`,
    ),
    // 비공개는 comlog 회차에만 허용
    check(
      'post_private_kind_check',
      sql`${table.visibility} <> 'private' or ${table.kind} = 'comlog'`,
    ),
    check('post_kind_check', sql`${table.kind} in ('post', 'comlog')`),
    check('post_locale_check', sql`${table.locale} in ('ko', 'en')`),
    check(
      'post_author_display_check',
      sql`${table.authorDisplay} in ('name', 'login', 'nickname')`,
    ),
    check(
      'post_author_nickname_check',
      sql`(${table.authorDisplay} = 'nickname') = (${table.authorNickname} is not null)`,
    ),
  ],
);

// 언어별 본문의 출처 ('원문' | 'AI 번역')
export const POST_TRANSLATION_ORIGINS = ['original', 'machine'] as const;
export type PostTranslationOrigin = (typeof POST_TRANSLATION_ORIGINS)[number];

/**
 * 게시글 언어별 본문
 *
 * - post_translation: 게시글 하나의 언어마다 한 행 (제목, slug, 요약, 본문 스냅샷)
 *   → 원문 행(origin = 'original')은 글마다 하나, 게시 액션이 게시글과 같은 트랜잭션에서 씀
 *   → AI 번역 행(origin = 'machine')은 번역 작업이 씀 (다음 단계), 원문 행을 덮지 않음
 *   → 공개 범위·임시 조치·작성자 표시 같은 게시 설정은 이 테이블에 없고 post 를 따름
 *     (공개 조회는 반드시 post 와 조인해 노출 조건을 거침)
 *   → 게시글이 삭제되면 함께 삭제됨
 */
export const postTranslation = comdraftSchema.table(
  'post_translation',
  {
    postId: text('post_id')
      .notNull()
      .references(() => post.id, { onDelete: 'cascade' }),
    locale: text('locale').$type<Locale>().notNull(),
    // 본문 첫 제목에서 뽑은 제목
    title: text('title').notNull(),
    // 이 언어 제목에서 만든 slug (비어 있을 수 있음)
    slug: text('slug').notNull(),
    // 본문 첫 문단 요약 (피드 카드와 페이지 설명용)
    excerpt: text('excerpt').notNull(),
    // 정리를 거친 본문 스냅샷 (Tiptap 문서)
    content: jsonb('content').notNull(),
    origin: text('origin').$type<PostTranslationOrigin>().notNull(),
    // 번역한 원문의 post.updated_at (원문 행은 null, 원문이 다시 게시됐는지 비교용)
    sourceUpdatedAt: timestamp('source_updated_at', {
      withTimezone: true,
      precision: 3,
    }),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    // 글마다 언어당 한 행 (언어 필터의 조인도 이 키를 씀)
    primaryKey({ columns: [table.postId, table.locale] }),
    // 원문 행은 글마다 하나
    uniqueIndex('post_translation_original_unique')
      .on(table.postId)
      .where(sql`${table.origin} = 'original'`),
    check(
      'post_translation_locale_check',
      sql`${table.locale} in ('ko', 'en')`,
    ),
    check(
      'post_translation_origin_check',
      sql`${table.origin} in ('original', 'machine')`,
    ),
    check(
      'post_translation_source_updated_check',
      sql`(${table.origin} = 'original') = (${table.sourceUpdatedAt} is null)`,
    ),
  ],
);

/**
 * 게시글 조회 기록
 *
 * - post_view: 센 조회만 한 줄씩 (같은 글 같은 사람은 30일에 한 번, 글쓴이 본인 제외)
 *   → 화면에 표시하지 않고 인기·핫 게시글 집계용 (예: 최근 7일 줄 수)
 *   → viewer_key: 로그인 `user:{userId}`, 비로그인 `anon:{쿠키 uuid}`
 *   → 게시글이 삭제되면 함께 삭제됨
 */
export const postView = comdraftSchema.table(
  'post_view',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    postId: text('post_id')
      .notNull()
      .references(() => post.id, { onDelete: 'cascade' }),
    viewerKey: text('viewer_key').notNull(),
    viewedAt: timestamp('viewed_at', { withTimezone: true, precision: 3 })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    // 같은 사람의 최근 기록 확인 (30일 규칙)
    index('post_view_post_viewer_idx').on(
      table.postId,
      table.viewerKey,
      table.viewedAt.desc(),
    ),
    // 글별 기간 집계
    index('post_view_post_viewed_idx').on(table.postId, table.viewedAt),
  ],
);

export const postRelations = relations(post, ({ one, many }) => ({
  draft: one(draft, {
    fields: [post.draftId],
    references: [draft.id],
  }),
  user: one(user, {
    fields: [post.userId],
    references: [user.id],
  }),
  translations: many(postTranslation),
}));

export const postTranslationRelations = relations(
  postTranslation,
  ({ one }) => ({
    post: one(post, {
      fields: [postTranslation.postId],
      references: [post.id],
    }),
  }),
);
