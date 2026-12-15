import 'server-only';
import { cache } from 'react';
import {
  and,
  count,
  desc,
  eq,
  exists,
  isNull,
  sql,
  type AnyColumn,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { JSONContent } from '@tiptap/core';
import { db } from '@/lib/db';
import {
  draft,
  post,
  postTranslation,
  user,
  type PostVisibility,
} from '@/lib/db/schema';
import { regularPostCondition } from '@/lib/posts/kind';
import { resolvePostAuthor, type PostAuthor } from '@/lib/posts/author-display';
import type { Locale } from '@/lib/i18n/config';
import { originalTranslationOf } from '@/lib/posts/translation-sql';
import {
  groupPostLanguages,
  pickTranslation,
  sortPostLanguages,
  type PostLanguage,
} from '@/lib/posts/translations';
import type { SitemapPost } from '@/lib/seo/sitemap';
import {
  POST_LIST_PAGE_SIZE,
  type PostListFilters,
} from '@/lib/posts/post-list';

export interface PublishedPost {
  id: string;
  // 보여 주는 언어 행의 값 (화면 언어 행, 없으면 원문 행)
  slug: string;
  title: string;
  excerpt: string;
  content: JSONContent;
  locale: Locale;
  // 원문 언어
  sourceLocale: Locale;
  // 본문이 있는 언어와 그 언어의 slug (hreflang 용)
  languages: PostLanguage[];
  visibility: PostVisibility;
  publishedAt: Date;
  updatedAt: Date;
  // 임시 조치된 글 (상세에서 내용 대신 안내만 보여 줌)
  isBanned: boolean;
  // 게시할 때 고른 표시 설정을 적용한 작성자 (사진·프로필 링크는 숨겼으면 null)
  author: PostAuthor;
  // 기술 태그 (키워드, article:tag, 구조화 데이터용)
  tags: string[];
}

/** 화면에 보여 줄 수 있는 원문 행이 있는 글 (마이그레이션과 배포 사이 원문 행이 없는 글은 보정 SQL 전까지 빠짐) */
const hasOriginalTranslation = () =>
  exists(
    db
      .select({ one: sql`1` })
      .from(postTranslation)
      .where(originalTranslationOf()),
  );

/** 그 언어 본문이 있는 글 (목록 언어 필터) */
const hasTranslationIn = (locale: Locale) =>
  exists(
    db
      .select({ one: sql`1` })
      .from(postTranslation)
      .where(
        and(
          eq(postTranslation.postId, post.id),
          eq(postTranslation.locale, locale),
        ),
      ),
  );

/** 공개 목록·사이트맵에 오르는 글: 일반 글, 공개, 임시 조치 아님, 원문 행 있음 */
const listedPostCondition = () =>
  and(
    regularPostCondition(),
    eq(post.visibility, 'public'),
    isNull(post.bannedAt),
    hasOriginalTranslation(),
  );

/**
 * 게시글 상세 조회 (공개와 일부 공개 모두, 주소를 아는 사람만 열 수 있음)
 * - 보여 주는 본문은 화면 언어 행, 없으면 원문 행 (원문 행이 없으면 null)
 * - 본문은 보여 줄 행과 원문 행만 가져옴 (다른 언어는 slug 만, hreflang 용)
 * - React cache 로 감싸 generateMetadata·오픈그래프 이미지와 페이지가 한 요청에서 한 번만 조회
 */
export const getPublishedPost = cache(
  async (id: string, locale: Locale): Promise<PublishedPost | null> => {
    const [row] = await db
      .select({
        id: post.id,
        visibility: post.visibility,
        sourceLocale: post.locale,
        publishedAt: post.publishedAt,
        updatedAt: post.updatedAt,
        tags: post.tags,
        bannedAt: post.bannedAt,
        authorName: user.name,
        authorImage: user.image,
        authorGithubLogin: user.githubLogin,
        authorDisplay: post.authorDisplay,
        authorNickname: post.authorNickname,
        showAuthorProfile: post.showAuthorProfile,
      })
      .from(post)
      .innerJoin(user, eq(post.userId, user.id))
      .where(and(eq(post.id, id), regularPostCondition()))
      .limit(1);

    if (!row) return null;

    const translations = await db
      .select({
        locale: postTranslation.locale,
        origin: postTranslation.origin,
        slug: postTranslation.slug,
        title: postTranslation.title,
        excerpt: postTranslation.excerpt,
        content: sql<JSONContent | null>`case when ${postTranslation.locale} = ${locale} or ${postTranslation.origin} = 'original' then ${postTranslation.content} end`,
      })
      .from(postTranslation)
      .where(eq(postTranslation.postId, id));
    const shown = pickTranslation(translations, locale);

    if (!shown?.content) return null;

    const {
      authorName,
      authorImage,
      authorGithubLogin,
      authorDisplay,
      authorNickname,
      showAuthorProfile,
      bannedAt,
      ...rest
    } = row;

    return {
      ...rest,
      locale: shown.locale,
      slug: shown.slug,
      title: shown.title,
      excerpt: shown.excerpt,
      content: shown.content,
      languages: sortPostLanguages(
        translations.map(({ locale, slug }) => ({ locale, slug })),
      ),
      isBanned: bannedAt !== null,
      author: resolvePostAuthor(
        {
          name: authorName,
          image: authorImage,
          githubLogin: authorGithubLogin,
        },
        {
          mode: authorDisplay,
          nickname: authorNickname,
          showProfile: showAuthorProfile,
        },
      ),
    };
  },
);

/**
 * 게시글 본문의 첫 번째 이미지 주소 (게시 때 공개 버킷 주소로 정리됨, 없으면 null)
 * - 본문 전체를 가져오지 않고 DB 에서 첫 이미지 주소만 뽑음 (인용구 등 안쪽 이미지도 본문 순서대로)
 * - 게시글 목록과 comlog 회차 목록이 같은 규칙을 씀 (content 는 언어 행의 본문 칸)
 */
export const firstImageSrc = (content: AnyColumn | SQL) =>
  sql<
    string | null
  >`nullif(jsonb_path_query_first(${content}, 'strict $.**?(@.type == "image").attrs.src') #>> '{}', '')`;

export interface PostListItem {
  id: string;
  // 고른 언어 행의 언어 (필터 언어 → 화면 언어 → 원문 순, 링크 언어는 목록 페이지가 필터로 정함)
  locale: Locale;
  slug: string;
  title: string;
  excerpt: string;
  // 본문의 첫 번째 이미지 주소 (게시 때 공개 버킷 주소로 정리됨, 없으면 null)
  thumbnailUrl: string | null;
}

export interface PostListPage {
  posts: PostListItem[];
  // 전체 쪽 수 (공개 글이 없으면 0)
  totalPages: number;
}

/**
 * 게시글 목록 한 쪽 (공개 글만, 처음 게시한 시각 최신순, 쪽 번호 기반)
 * - 언어 필터가 걸리면 그 언어 본문이 있는 글만 (post_translation 행 존재)
 * - 제목·요약은 필터 언어 → 화면 언어 → 원문 순서로 고른 행
 * - 같은 시각이면 ID 역순으로 정렬해 쪽 사이에 빠지거나 겹치는 글이 없음
 * - 썸네일은 본문 전체를 가져오지 않고 DB 에서 원문 본문의 첫 이미지 주소만 뽑음 (번역은 이미지 주소를 바꾸지 않음)
 */
export const getPostListPage = async (
  page: number,
  filters: PostListFilters,
  locale: Locale,
): Promise<PostListPage> => {
  const where = and(
    listedPostCondition(),
    filters.language ? hasTranslationIn(filters.language) : undefined,
  );
  const source = alias(postTranslation, 'source');
  const preferred = alias(postTranslation, 'preferred');

  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        id: post.id,
        locale: sql<Locale>`coalesce(${preferred.locale}, ${source.locale})`,
        slug: sql<string>`coalesce(${preferred.slug}, ${source.slug})`,
        title: sql<string>`coalesce(${preferred.title}, ${source.title})`,
        excerpt: sql<string>`coalesce(${preferred.excerpt}, ${source.excerpt})`,
        thumbnailUrl: firstImageSrc(source.content),
      })
      .from(post)
      .innerJoin(source, originalTranslationOf(source))
      .leftJoin(
        preferred,
        and(
          eq(preferred.postId, post.id),
          eq(preferred.locale, filters.language ?? locale),
        ),
      )
      .where(where)
      .orderBy(desc(post.publishedAt), desc(post.id))
      .limit(POST_LIST_PAGE_SIZE)
      .offset((page - 1) * POST_LIST_PAGE_SIZE),
    db.select({ total: count() }).from(post).where(where),
  ]);

  return {
    posts: rows,
    totalPages: Math.ceil(total / POST_LIST_PAGE_SIZE),
  };
};

/** 사이트맵에 넣을 공개 글의 언어별 주소 정보 (일부 공개·임시 조치 글은 제외) */
export const listPublicPostPaths = async (): Promise<SitemapPost[]> => {
  const rows = await db
    .select({
      id: post.id,
      sourceLocale: post.locale,
      locale: postTranslation.locale,
      slug: postTranslation.slug,
      // 언어 행의 수정 시각 (번역본은 원문을 다시 게시해도 번역을 다시 해야 바뀜)
      updatedAt: postTranslation.updatedAt,
    })
    .from(post)
    .innerJoin(postTranslation, eq(postTranslation.postId, post.id))
    .where(listedPostCondition())
    .orderBy(desc(post.publishedAt), desc(post.id));

  return groupPostLanguages(rows);
};

/**
 * 저장소 연결을 해제하면 함께 삭제되는 초안과 게시글 수
 * - 게시글은 초안에 딸려 있어 초안이 지워지면 같이 지워짐
 */
export const countRepositoryContent = async (
  userId: string,
  repositoryId: string,
): Promise<{ drafts: number; posts: number }> => {
  const ownDrafts = and(
    eq(draft.userId, userId),
    eq(draft.repositoryId, repositoryId),
  );

  const [drafts, [postRow]] = await Promise.all([
    db.$count(draft, ownDrafts),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(post)
      .innerJoin(draft, eq(post.draftId, draft.id))
      .where(ownDrafts),
  ]);

  return { drafts, posts: postRow?.count ?? 0 };
};
