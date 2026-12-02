// comlog 공개 화면의 행→화면 변환 (DB 를 import 하지 않는 순수 함수, 공개 판단은 모두 rules 의 함수로)

import {
  canViewEntry,
  effectiveVisibility,
  isListedEntry,
  type ComlogAccess,
  type ComlogVisibility,
} from '@/lib/comlog/rules';
import type { DraftKind } from '@/lib/studio/options';

// 프로젝트 페이지·이전/다음 계산에 쓰는 회차 행 (본문 없이 가벼운 칸만)
export interface ComlogEntryRow {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  visibility: ComlogVisibility;
  bannedAt: Date | null;
  publishedAt: Date;
  // 본문 첫 이미지 주소 (없으면 null)
  thumbnailUrl: string | null;
}

// 화면에 그리는 회차 항목 (공개 범위·밴 칸은 남기지 않음)
export interface ComlogEntryListItem {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  publishedAt: Date;
  thumbnailUrl: string | null;
  // 실효 비공개 (작성자에게만 보이므로 작성자 화면에서만 true 가 나옴)
  isPrivate: boolean;
  // 회차 자체가 일부 공개 (작성자 화면의 표시용, 남에게는 keepId 로 남긴 회차에서만 true)
  isUnlisted: boolean;
}

/**
 * 프로젝트 회차 목록·이전/다음에 오르는 회차인지
 * - 볼 수 있어야 하고(canViewEntry), 작성자가 아니면 회차 자체가 일부 공개인 것은 주소로만 열림 (목록에서 뺌)
 * - 회차가 공개면 프로젝트가 일부 공개여도(주소로 연 프로젝트 페이지) 목록에 오름
 * - keepId: 지금 연 회차 (일부 공개여도 이전/다음 계산 기준으로 남김)
 */
const isOnProjectList = (
  row: ComlogEntryRow,
  access: ComlogAccess,
  viewerId: string | null,
  keepId?: string,
): boolean =>
  canViewEntry(access, row, viewerId) &&
  (viewerId === access.ownerId ||
    row.visibility !== 'unlisted' ||
    row.id === keepId);

/**
 * 프로젝트 회차 목록에 오르는 회차만 화면 항목으로 (들어온 순서 = 최신순 유지)
 * - 비공개·일부 공개 회차는 작성자에게만 남고 각각 표시를 붙임
 * - 밴된 회차, 꺼짐·밴된 프로젝트의 회차는 작성자에게도 빠짐
 */
export const toEntryListItems = (
  rows: ComlogEntryRow[],
  access: ComlogAccess,
  viewerId: string | null,
  keepId?: string,
): ComlogEntryListItem[] =>
  rows
    .filter((row) => isOnProjectList(row, access, viewerId, keepId))
    .map((row) => ({
      id: row.id,
      slug: row.slug,
      title: row.title,
      excerpt: row.excerpt,
      publishedAt: row.publishedAt,
      thumbnailUrl: row.thumbnailUrl,
      isPrivate:
        effectiveVisibility(access.projectVisibility, row.visibility) ===
        'private',
      isUnlisted: row.visibility === 'unlisted',
    }));

/**
 * 회차 상세의 이전(더 오래된)·다음(더 최근) 회차
 * - items 는 toEntryListItems(…, 지금 연 회차 id) 결과(최신순)라 목록에 오르지 않는 회차는 이미 빠져 있음
 */
export const pickAdjacentEntries = <T extends { id: string }>(
  items: T[],
  currentId: string,
): { previous: T | null; next: T | null } => {
  const index = items.findIndex((item) => item.id === currentId);

  if (index === -1) {
    return { previous: null, next: null };
  }

  return {
    previous: items[index + 1] ?? null,
    next: items[index - 1] ?? null,
  };
};

export interface ListedProjectRow {
  projectId: string;
  access: ComlogAccess;
  entry: Pick<ComlogEntryRow, 'visibility' | 'bannedAt' | 'publishedAt'>;
}

export interface ListedProjectSummary {
  projectId: string;
  // 목록에 오를(실효 공개) 회차 수
  entryCount: number;
  // 목록에 오를 회차 중 가장 최근 게시 시각 (목록 정렬 기준, "최근 업데이트")
  latestPublishedAt: Date;
}

/**
 * /comlog 목록에 오를 프로젝트: 목록에 오를 회차가 하나 이상인 것만, 최근 회차 게시순
 * - 같은 시각이면 프로젝트 ID 역순이라 쪽 사이에 빠지거나 겹치지 않음
 */
export const summarizeListedProjects = (
  rows: ListedProjectRow[],
): ListedProjectSummary[] => {
  const byProject = new Map<string, ListedProjectSummary>();

  for (const { projectId, access, entry } of rows) {
    if (!isListedEntry(access, entry)) {
      continue;
    }

    const current = byProject.get(projectId);

    byProject.set(projectId, {
      projectId,
      entryCount: (current?.entryCount ?? 0) + 1,
      latestPublishedAt:
        current && current.latestPublishedAt > entry.publishedAt
          ? current.latestPublishedAt
          : entry.publishedAt,
    });
  }

  return [...byProject.values()].sort(
    (a, b) =>
      b.latestPublishedAt.getTime() - a.latestPublishedAt.getTime() ||
      b.projectId.localeCompare(a.projectId),
  );
};

interface PairedPostAccess {
  kind: DraftKind;
  visibility: ComlogVisibility;
  bannedAt: Date | null;
}

/** 짝 블로그 글 링크: 게시된 일반 글이 공개·일부 공개이고 밴이 아닐 때만 */
export const isLinkablePairedPost = (post: PairedPostAccess | null): boolean =>
  post !== null &&
  post.kind === 'post' &&
  post.bannedAt === null &&
  post.visibility !== 'private';
