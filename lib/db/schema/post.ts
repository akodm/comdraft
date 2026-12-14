import { relations, sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgPolicy,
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
import type {
  TranslationErrorCode,
  TranslationJobStatus,
  TranslationSource,
} from '@/lib/translation/contract';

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

// 번역 행 쓰기 정책의 조건: AI 번역 행이고, 같은 글·그 언어를 대상으로 진행 중인 번역 작업이 있음
// (정책 안의 칸 이름은 정책이 걸린 post_translation 행을 가리킴)
const machineWriteCheck = sql`origin = 'machine' and source_updated_at is not null and exists (
  select 1 from "comdraft"."post_translation_job" j
  where j.post_id = post_translation.post_id
    and j.target_locale = post_translation.locale
    and j.status = 'running'
)`;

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
    // 행 정책: 테이블 주인(앱 계정 comdraft)은 받지 않고, 번역 전용 계정(comdraft_translation)만 받음
    // (계정이 없어도 마이그레이션이 돌도록 public 대상, 실제 권한은 계정 SQL 의 칸 GRANT 로 좁힘)
    pgPolicy('post_translation_read', {
      for: 'select',
      to: 'public',
      using: sql`true`,
    }),
    // AI 번역 행만, 그 글·언어를 대상으로 진행 중인 번역 작업이 있을 때만 (원문 행 쓰기·작업 없는 쓰기 차단)
    pgPolicy('post_translation_machine_insert', {
      for: 'insert',
      to: 'public',
      withCheck: machineWriteCheck,
    }),
    // 기존 행도 AI 번역 행일 때만 (원문 행을 덮지 못함). 삭제 정책은 없음 (주인 외 삭제 불가)
    pgPolicy('post_translation_machine_update', {
      for: 'update',
      to: 'public',
      using: sql`origin = 'machine'`,
      withCheck: machineWriteCheck,
    }),
  ],
);

/**
 * 게시글 번역 작업
 *
 * - post_translation_job: 번역 요청 하나의 언어 하나 (draft_prompt 와 분리해 사용자 사용량 합계에 넣지 않음)
 *   → source: 요청할 때의 원문 스냅숏 (번역 함수는 원문 행을 읽지 않고 이 값만 씀)
 *   → source_updated_at: 요청할 때의 post.updated_at (저장 때 원문이 다시 게시됐는지 비교)
 *   → used_tokens, used_cost: 서비스 비용 기록 (마이크로달러, 사용자 한도와 무관)
 *   → 같은 글·언어로 진행 중인 작업은 하나만
 */
export const postTranslationJob = comdraftSchema.table(
  'post_translation_job',
  {
    id: text('id').primaryKey(),
    postId: text('post_id')
      .notNull()
      .references(() => post.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    sourceLocale: text('source_locale').$type<Locale>().notNull(),
    targetLocale: text('target_locale').$type<Locale>().notNull(),
    sourceUpdatedAt: timestamp('source_updated_at', {
      withTimezone: true,
      precision: 3,
    }).notNull(),
    source: jsonb('source').$type<TranslationSource>().notNull(),
    status: text('status')
      .$type<TranslationJobStatus>()
      .default('queued')
      .notNull(),
    errorCode: text('error_code').$type<TranslationErrorCode>(),
    model: text('model').default('sonnet').notNull(),
    usedTokens: integer('used_tokens').default(0).notNull(),
    usedCost: bigint('used_cost', { mode: 'number' }).default(0).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 })
      .defaultNow()
      .notNull(),
    startedAt: timestamp('started_at', { withTimezone: true, precision: 3 }),
    finishedAt: timestamp('finished_at', { withTimezone: true, precision: 3 }),
  },
  (table) => [
    // 같은 글·언어로 진행 중인 작업은 하나만
    uniqueIndex('post_translation_job_active_unique')
      .on(table.postId, table.targetLocale)
      .where(sql`${table.status} in ('queued', 'running')`),
    // 사용자당 최근 24시간 요청 수
    index('post_translation_job_user_created_idx').on(
      table.userId,
      table.createdAt,
    ),
    // 글의 언어별 최신 작업 (상태 조회)
    index('post_translation_job_post_created_idx').on(
      table.postId,
      table.createdAt,
    ),
    check(
      'post_translation_job_locale_check',
      sql`${table.sourceLocale} in ('ko', 'en') and ${table.targetLocale} in ('ko', 'en') and ${table.sourceLocale} <> ${table.targetLocale}`,
    ),
    check(
      'post_translation_job_status_check',
      sql`${table.status} in ('queued', 'running', 'completed', 'failed')`,
    ),
    check('post_translation_job_model_check', sql`${table.model} = 'sonnet'`),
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
