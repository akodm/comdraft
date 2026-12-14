import 'server-only';
import { cache } from 'react';
import { and, desc, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import type { JSONContent } from '@tiptap/core';
import {
  pickAdjacentEntries,
  summarizeListedProjects,
  toEntryListItems,
  isLinkablePairedPost,
  type ComlogEntryListItem,
  type ComlogEntryRow,
} from '@/lib/comlog/entries';
import {
  canViewEntry,
  canViewProject,
  effectiveVisibility,
  isIndexable,
  isIndexableProject,
  isListedEntry,
  showGithubLink,
  type ComlogAccess,
  type ComlogVisibility,
} from '@/lib/comlog/rules';
import { db } from '@/lib/db';
import {
  comlogProject,
  draft,
  githubRepository,
  image,
  post,
  postTranslation,
  user,
  type ComlogProjectStatus,
} from '@/lib/db/schema';
import type { Locale } from '@/lib/i18n/config';
import { getImagePublicUrl, isUuid } from '@/lib/images/rules';
import { resolvePostAuthor, type PostAuthor } from '@/lib/posts/author-display';
import { firstImageSrc } from '@/lib/posts/queries';
import { originalTranslationOf } from '@/lib/posts/translation-sql';
import type { SitemapComlog } from '@/lib/seo/sitemap';
import { getSupabaseUrl } from '@/lib/supabase/server';

/**
 * comlog 공개 화면 조회 (/comlog 목록, 프로젝트 페이지, 회차 상세, 사이트맵, 조회 기록)
 * - 볼 수 있는지·목록에 오르는지는 모두 lib/comlog/rules 의 함수로 판단 (SQL 조건은 조회량을 줄이는 사전 거르기만)
 * - 회차 = kind 가 comlog 인 게시글, 프로젝트와는 초안의 (사용자, 저장소) 로 이어짐
 */

// /comlog 목록 한 쪽의 프로젝트 수
export const COMLOG_PROJECT_PAGE_SIZE = 24;

// 카드에 보여 줄 소개 앞부분 (나머지는 화면에서 줄 수로 자름)
const CARD_INTRO_MAX = 200;

// 회차 게시글과 프로젝트를 잇는 조인 조건 (같은 사용자·같은 저장소)
const projectOfDraft = (): SQL =>
  and(
    eq(comlogProject.userId, draft.userId),
    eq(comlogProject.repositoryId, draft.repositoryId),
  ) as SQL;

// 목록·사이트맵 사전 거르기: 켜져 있고 밴이 아닌 공개 프로젝트 (최종 판단은 rules 함수)
const publicProjectCondition = () =>
  and(
    eq(comlogProject.enabled, true),
    isNull(comlogProject.bannedAt),
    eq(comlogProject.visibility, 'public'),
  );

const projectAccessColumns = {
  enabled: comlogProject.enabled,
  bannedAt: comlogProject.bannedAt,
  ownerId: comlogProject.userId,
  projectVisibility: comlogProject.visibility,
};

const toAccess = (row: ComlogAccess): ComlogAccess => ({
  enabled: row.enabled,
  bannedAt: row.bannedAt,
  ownerId: row.ownerId,
  projectVisibility: row.projectVisibility,
});

// 대표 이미지 주소 (없으면 null: 화면은 이름으로 만든 자동 이미지를 씀)
const toCoverUrl = (path: string | null): string | null =>
  path ? getImagePublicUrl(getSupabaseUrl(), path) : null;

// 프로젝트 카드·페이지 공통 칸 (작성자는 프로젝트의 작성자 표시 설정을 따름)
const projectCardColumns = {
  id: comlogProject.id,
  slug: comlogProject.slug,
  name: comlogProject.name,
  intro: comlogProject.intro,
  status: comlogProject.status,
  techStack: comlogProject.techStack,
  coverPath: image.path,
  authorName: user.name,
  authorImage: user.image,
  authorGithubLogin: user.githubLogin,
  authorDisplay: comlogProject.authorDisplay,
  authorNickname: comlogProject.authorNickname,
  showAuthorProfile: comlogProject.showAuthorProfile,
};

interface ProjectAuthorRow {
  authorName: string;
  authorImage: string | null;
  authorGithubLogin: string | null;
  authorDisplay: (typeof comlogProject.$inferSelect)['authorDisplay'];
  authorNickname: string | null;
  showAuthorProfile: boolean;
}

const toAuthor = (row: ProjectAuthorRow): PostAuthor =>
  resolvePostAuthor(
    {
      name: row.authorName,
      image: row.authorImage,
      githubLogin: row.authorGithubLogin,
    },
    {
      mode: row.authorDisplay,
      nickname: row.authorNickname,
      showProfile: row.showAuthorProfile,
    },
  );

export interface ComlogProjectCard {
  id: string;
  slug: string;
  name: string;
  // 소개 앞부분 (비어 있을 수 있음)
  intro: string;
  status: ComlogProjectStatus;
  coverUrl: string | null;
  author: PostAuthor;
  // 목록에 오른(실효 공개) 회차 수
  entryCount: number;
  // 가장 최근 회차 게시 시각 (목록 정렬 기준)
  latestPublishedAt: Date;
}

export interface ComlogProjectCardPage {
  projects: ComlogProjectCard[];
  // 전체 쪽 수 (목록에 오를 프로젝트가 없으면 0)
  totalPages: number;
}

/**
 * /comlog 목록 한 쪽: 켜짐·밴 아님·공개 프로젝트 중 목록에 오를 회차가 하나 이상인 것, 최근 회차 게시순
 * - 정렬 기준(최근 회차 게시 시각)을 계산하려고 후보 회차를 모두 읽고 rules 함수로 거른 뒤 쪽을 자름
 */
export const listComlogProjects = async (
  page: number,
): Promise<ComlogProjectCardPage> => {
  const rows = await db
    .select({
      projectId: comlogProject.id,
      ...projectAccessColumns,
      visibility: post.visibility,
      entryBannedAt: post.bannedAt,
      publishedAt: post.publishedAt,
    })
    .from(post)
    .innerJoin(draft, eq(post.draftId, draft.id))
    .innerJoin(comlogProject, projectOfDraft())
    .where(and(eq(post.kind, 'comlog'), publicProjectCondition()));

  const summaries = summarizeListedProjects(
    rows.map((row) => ({
      projectId: row.projectId,
      access: toAccess(row),
      entry: {
        visibility: row.visibility,
        bannedAt: row.entryBannedAt,
        publishedAt: row.publishedAt,
      },
    })),
  );
  const shown = summaries.slice(
    (page - 1) * COMLOG_PROJECT_PAGE_SIZE,
    page * COMLOG_PROJECT_PAGE_SIZE,
  );
  const totalPages = Math.ceil(summaries.length / COMLOG_PROJECT_PAGE_SIZE);

  if (shown.length === 0) {
    return { projects: [], totalPages };
  }

  const cards = await db
    .select(projectCardColumns)
    .from(comlogProject)
    .innerJoin(user, eq(user.id, comlogProject.userId))
    .leftJoin(image, eq(image.id, comlogProject.coverImageId))
    .where(
      inArray(
        comlogProject.id,
        shown.map((summary) => summary.projectId),
      ),
    );
  const cardById = new Map(cards.map((card) => [card.id, card]));

  return {
    projects: shown.flatMap((summary) => {
      const card = cardById.get(summary.projectId);

      return card
        ? [
            {
              id: card.id,
              slug: card.slug,
              name: card.name,
              intro: card.intro.slice(0, CARD_INTRO_MAX),
              status: card.status,
              coverUrl: toCoverUrl(card.coverPath),
              author: toAuthor(card),
              entryCount: summary.entryCount,
              latestPublishedAt: summary.latestPublishedAt,
            },
          ]
        : [];
    }),
    totalPages,
  };
};

export interface ComlogProjectView {
  id: string;
  slug: string;
  name: string;
  intro: string;
  status: ComlogProjectStatus;
  techStack: string[];
  coverUrl: string | null;
  demoUrl: string | null;
  // 비공개 저장소이거나 표시를 끈 경우 null (저장소 full name 은 내보내지 않음)
  githubUrl: string | null;
  visibility: ComlogVisibility;
  updatedAt: Date;
  author: PostAuthor;
}

interface LoadedProject {
  view: ComlogProjectView;
  access: ComlogAccess;
  repositoryId: string;
}

// 프로젝트 한 행 + 저장소 공개 여부 + 작성자 (판단 없이 읽기만, 한 요청에서 한 번)
const loadProject = cache(
  async (projectId: string): Promise<LoadedProject | null> => {
    if (!isUuid(projectId)) return null;

    const [row] = await db
      .select({
        ...projectCardColumns,
        ...projectAccessColumns,
        repositoryId: comlogProject.repositoryId,
        demoUrl: comlogProject.demoUrl,
        showGithubLink: comlogProject.showGithubLink,
        updatedAt: comlogProject.updatedAt,
        repoIsPrivate: githubRepository.isPrivate,
        repoHtmlUrl: githubRepository.htmlUrl,
      })
      .from(comlogProject)
      .innerJoin(
        githubRepository,
        eq(githubRepository.id, comlogProject.repositoryId),
      )
      .innerJoin(user, eq(user.id, comlogProject.userId))
      .leftJoin(image, eq(image.id, comlogProject.coverImageId))
      .where(eq(comlogProject.id, projectId))
      .limit(1);

    if (!row) return null;

    return {
      access: toAccess(row),
      repositoryId: row.repositoryId,
      view: {
        id: row.id,
        slug: row.slug,
        name: row.name,
        intro: row.intro,
        status: row.status,
        techStack: row.techStack,
        coverUrl: toCoverUrl(row.coverPath),
        demoUrl: row.demoUrl,
        // 저장된 표시 설정만으로는 부족: 마지막으로 확인한 저장소 공개 여부까지 보고 정함
        githubUrl: showGithubLink(row, { isPrivate: row.repoIsPrivate })
          ? row.repoHtmlUrl
          : null,
        visibility: row.projectVisibility,
        updatedAt: row.updatedAt,
        author: toAuthor(row),
      },
    };
  },
);

/** 보는 사람이 볼 수 있는 프로젝트의 소개 (회차 없이, 오픈그래프 이미지용, 볼 수 없으면 null) */
export const getViewableComlogProject = async (
  projectId: string,
  viewerId: string | null,
): Promise<ComlogProjectView | null> => {
  const loaded = await loadProject(projectId);

  return loaded && canViewProject(loaded.access, viewerId) ? loaded.view : null;
};

// 한 프로젝트의 회차 (본문 없이, 최신순)
const listEntryRows = (
  ownerId: string,
  repositoryId: string,
): Promise<ComlogEntryRow[]> =>
  db
    .select({
      id: post.id,
      slug: postTranslation.slug,
      title: postTranslation.title,
      excerpt: postTranslation.excerpt,
      visibility: post.visibility,
      bannedAt: post.bannedAt,
      publishedAt: post.publishedAt,
      thumbnailUrl: firstImageSrc(postTranslation.content),
    })
    .from(post)
    // 회차는 원문만 보여 줌 (원문 행이 없는 회차는 보정 전까지 빠짐)
    .innerJoin(postTranslation, originalTranslationOf())
    .innerJoin(draft, eq(post.draftId, draft.id))
    .where(
      and(
        eq(post.kind, 'comlog'),
        eq(draft.userId, ownerId),
        eq(draft.repositoryId, repositoryId),
      ),
    )
    .orderBy(desc(post.publishedAt), desc(post.id));

export interface ComlogProjectPage {
  project: ComlogProjectView;
  entries: ComlogEntryListItem[];
  // 보는 사람이 작성자 (비공개 표시 안내용)
  isOwner: boolean;
  // 검색 노출 대상 (아니면 noindex)
  isIndexable: boolean;
}

/**
 * 프로젝트 페이지 (볼 수 없으면 null → 404)
 * - 회차는 보는 사람이 볼 수 있는 것만 최신순, 작성자에게는 비공개 회차도 표시와 함께
 */
export const getComlogProjectPage = cache(
  async (
    projectId: string,
    viewerId: string | null,
  ): Promise<ComlogProjectPage | null> => {
    const loaded = await loadProject(projectId);

    if (!loaded || !canViewProject(loaded.access, viewerId)) return null;

    const rows = await listEntryRows(
      loaded.access.ownerId,
      loaded.repositoryId,
    );

    // 보는 사람과 무관하게 목록에 오를 회차 수로 색인 여부를 정함 (작성자에게도 같은 meta)
    const listedCount = rows.filter((row) =>
      isListedEntry(loaded.access, row),
    ).length;

    return {
      project: loaded.view,
      entries: toEntryListItems(rows, loaded.access, viewerId),
      isOwner: viewerId === loaded.access.ownerId,
      isIndexable: isIndexableProject(loaded.access, listedCount),
    };
  },
);

export interface ComlogEntryDetail {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  content: JSONContent;
  locale: Locale;
  tags: string[];
  publishedAt: Date;
  updatedAt: Date;
  // 회차를 게시할 때 고른 작성자 표시 (프로젝트 설정이 아님)
  author: PostAuthor;
  // 실효 비공개 (작성자에게만 보임)
  isPrivate: boolean;
}

type EntryLink = Pick<ComlogEntryListItem, 'id' | 'slug' | 'title'>;

export interface ComlogEntryPage {
  project: ComlogProjectView;
  entry: ComlogEntryDetail;
  // 보는 사람이 볼 수 있는 회차 사이의 이전(더 오래된)·다음(더 최근)
  previous: EntryLink | null;
  next: EntryLink | null;
  // 함께 만든 블로그 글 (게시되어 있고 공개·일부 공개이며 밴이 아닐 때만)
  pairedPost: { id: string; slug: string } | null;
  isIndexable: boolean;
}

// 짝 초안의 게시글 (게시 전이거나 지워졌으면 null)
const findPairedPost = async (ownerId: string, pairedDraftId: string) => {
  const [row] = await db
    .select({
      id: post.id,
      // 짝 글 링크는 원문 주소
      slug: postTranslation.slug,
      kind: post.kind,
      visibility: post.visibility,
      bannedAt: post.bannedAt,
    })
    .from(post)
    .innerJoin(postTranslation, originalTranslationOf())
    .where(and(eq(post.draftId, pairedDraftId), eq(post.userId, ownerId)))
    .limit(1);

  return row && isLinkablePairedPost(row)
    ? { id: row.id, slug: row.slug }
    : null;
};

const toEntryLink = (item: ComlogEntryListItem | null): EntryLink | null =>
  item && { id: item.id, slug: item.slug, title: item.title };

/** 회차 상세 (볼 수 없거나 그 프로젝트의 회차가 아니면 null → 404) */
export const getComlogEntryPage = cache(
  async (
    projectId: string,
    postId: string,
    viewerId: string | null,
  ): Promise<ComlogEntryPage | null> => {
    const loaded = await loadProject(projectId);

    if (!loaded) return null;

    const { access, repositoryId, view } = loaded;
    const [row] = await db
      .select({
        id: post.id,
        slug: postTranslation.slug,
        title: postTranslation.title,
        excerpt: postTranslation.excerpt,
        content: postTranslation.content,
        locale: postTranslation.locale,
        tags: post.tags,
        visibility: post.visibility,
        bannedAt: post.bannedAt,
        publishedAt: post.publishedAt,
        updatedAt: post.updatedAt,
        authorName: user.name,
        authorImage: user.image,
        authorGithubLogin: user.githubLogin,
        authorDisplay: post.authorDisplay,
        authorNickname: post.authorNickname,
        showAuthorProfile: post.showAuthorProfile,
        pairedDraftId: draft.pairedDraftId,
      })
      .from(post)
      .innerJoin(postTranslation, originalTranslationOf())
      .innerJoin(draft, eq(post.draftId, draft.id))
      .innerJoin(user, eq(user.id, post.userId))
      .where(
        and(
          eq(post.id, postId),
          eq(post.kind, 'comlog'),
          eq(draft.userId, access.ownerId),
          eq(draft.repositoryId, repositoryId),
        ),
      )
      .limit(1);

    if (!row || !canViewEntry(access, row, viewerId)) return null;

    const [rows, pairedPost] = await Promise.all([
      listEntryRows(access.ownerId, repositoryId),
      row.pairedDraftId
        ? findPairedPost(access.ownerId, row.pairedDraftId)
        : Promise.resolve(null),
    ]);
    const { previous, next } = pickAdjacentEntries(
      // 지금 연 회차는 일부 공개여도 기준으로 남김 (앞뒤는 목록에 오르는 회차만)
      toEntryListItems(rows, access, viewerId, row.id),
      row.id,
    );

    return {
      project: view,
      entry: {
        id: row.id,
        slug: row.slug,
        title: row.title,
        excerpt: row.excerpt,
        content: row.content as JSONContent,
        locale: row.locale,
        tags: row.tags,
        publishedAt: row.publishedAt,
        updatedAt: row.updatedAt,
        author: toAuthor(row),
        isPrivate:
          effectiveVisibility(access.projectVisibility, row.visibility) ===
          'private',
      },
      previous: toEntryLink(previous),
      next: toEntryLink(next),
      pairedPost,
      isIndexable: isIndexable(access, row),
    };
  },
);

/** 사이트맵: 검색 노출 대상 프로젝트 페이지와 목록에 오를 회차 (일부 공개·비공개·꺼짐·밴, 회차가 없는 프로젝트는 빠짐) */
export const listComlogSitemapEntries = async (): Promise<SitemapComlog> => {
  const [projects, entries] = await Promise.all([
    db
      .select({
        id: comlogProject.id,
        slug: comlogProject.slug,
        updatedAt: comlogProject.updatedAt,
        ...projectAccessColumns,
      })
      .from(comlogProject)
      .where(publicProjectCondition()),
    db
      .select({
        projectId: comlogProject.id,
        projectSlug: comlogProject.slug,
        ...projectAccessColumns,
        id: post.id,
        slug: postTranslation.slug,
        locale: postTranslation.locale,
        visibility: post.visibility,
        entryBannedAt: post.bannedAt,
        updatedAt: post.updatedAt,
      })
      .from(post)
      .innerJoin(postTranslation, originalTranslationOf())
      .innerJoin(draft, eq(post.draftId, draft.id))
      .innerJoin(comlogProject, projectOfDraft())
      .where(and(eq(post.kind, 'comlog'), publicProjectCondition()))
      .orderBy(desc(post.publishedAt), desc(post.id)),
  ]);

  const listedEntries = entries.filter((row) =>
    isListedEntry(toAccess(row), {
      visibility: row.visibility,
      bannedAt: row.entryBannedAt,
    }),
  );
  // 프로젝트별 목록에 오를 회차 수 (회차가 없는 프로젝트는 사이트맵에서 뺌)
  const listedCounts = new Map<string, number>();

  for (const row of listedEntries) {
    listedCounts.set(row.projectId, (listedCounts.get(row.projectId) ?? 0) + 1);
  }

  return {
    projects: projects
      .filter((project) =>
        isIndexableProject(
          toAccess(project),
          listedCounts.get(project.id) ?? 0,
        ),
      )
      .map(({ id, slug, updatedAt }) => ({ id, slug, updatedAt })),
    entries: listedEntries.map((row) => ({
      project: { id: row.projectId, slug: row.projectSlug },
      id: row.id,
      slug: row.slug,
      locale: row.locale,
      updatedAt: row.updatedAt,
    })),
  };
};

/**
 * 회차 조회 기록용 작성자 id (조회를 셀 회차가 아니면 null)
 * - 비로그인 기준으로 볼 수 있는 회차만 셈: 비공개는 작성자만 보고, 작성자 조회는 원래 세지 않음
 * - 꺼짐·밴된 프로젝트, 밴된 회차는 세지 않음
 */
export const getComlogEntryOwnerId = async (
  postId: string,
): Promise<string | null> => {
  const [row] = await db
    .select({
      ...projectAccessColumns,
      visibility: post.visibility,
      entryBannedAt: post.bannedAt,
    })
    .from(post)
    .innerJoin(draft, eq(post.draftId, draft.id))
    .innerJoin(comlogProject, projectOfDraft())
    .where(and(eq(post.id, postId), eq(post.kind, 'comlog')))
    .limit(1);

  if (!row) return null;

  const access = toAccess(row);

  return canViewEntry(
    access,
    { visibility: row.visibility, bannedAt: row.entryBannedAt },
    null,
  )
    ? access.ownerId
    : null;
};
