import 'server-only';
import { count, desc, eq, ilike, isNotNull, or, sql } from 'drizzle-orm';
import { logAdminAction } from '@/lib/admin/audit';
import type { ComlogBanAction } from '@/lib/admin/comlog-ban';
import { requireAdmin } from '@/lib/admin/guard';
import { ADMIN_PAGE_SIZE } from '@/lib/admin/pagination';
import { escapeLike } from '@/lib/admin/search';
import { revalidateComlogPages } from '@/lib/comlog/revalidate';
import { db } from '@/lib/db';
import {
  comlogProject,
  draft,
  post,
  user,
  type ComlogProjectStatus,
} from '@/lib/db/schema';
import type { ComlogVisibility } from '@/lib/comlog/rules';

/**
 * 어드민 comlog 프로젝트 조회·숨기기
 */

export interface ComlogProjectListFilters {
  q: string;
  page: number;
}

export interface ComlogProjectListRow {
  id: string;
  name: string;
  slug: string;
  status: ComlogProjectStatus;
  visibility: ComlogVisibility;
  enabled: boolean;
  bannedAt: Date | null;
  banReason: string | null;
  ownerEmail: string;
  ownerGithubLogin: string | null;
  entryCount: number;
}

// 프로젝트마다 센 회차 수 (회차 = kind 가 comlog 인 게시글, 프로젝트와는 초안의 사용자·저장소로 이어짐)
const entryCountSql = sql<number>`(select count(*)::int from ${post} inner join ${draft} on ${draft.id} = ${post.draftId} where ${post.kind} = 'comlog' and ${draft.userId} = ${comlogProject.userId} and ${draft.repositoryId} = ${comlogProject.repositoryId})`;

/**
 * 프로젝트 목록 (이름·소유자 부분 일치, 숨김 프로젝트가 먼저, 그 안에서는 최근 생성순, 50개씩)
 * - 소개 같은 본문은 읽지 않음
 */
export const listComlogProjects = async ({
  q,
  page,
}: ComlogProjectListFilters): Promise<{
  rows: ComlogProjectListRow[];
  total: number;
}> => {
  // 페이지를 거치지 않는 호출도 여기서 조회 권한(view)을 확인
  await requireAdmin('view');

  const term = q.trim();
  const pattern = `%${escapeLike(term)}%`;
  const where = term
    ? or(
        ilike(comlogProject.name, pattern),
        ilike(user.email, pattern),
        ilike(user.githubLogin, pattern),
      )
    : undefined;

  const [[totals], rows] = await Promise.all([
    db
      .select({ total: count() })
      .from(comlogProject)
      .innerJoin(user, eq(user.id, comlogProject.userId))
      .where(where),
    db
      .select({
        id: comlogProject.id,
        name: comlogProject.name,
        slug: comlogProject.slug,
        status: comlogProject.status,
        visibility: comlogProject.visibility,
        enabled: comlogProject.enabled,
        bannedAt: comlogProject.bannedAt,
        banReason: comlogProject.banReason,
        ownerEmail: user.email,
        ownerGithubLogin: user.githubLogin,
        entryCount: entryCountSql,
      })
      .from(comlogProject)
      .innerJoin(user, eq(user.id, comlogProject.userId))
      .where(where)
      .orderBy(
        desc(isNotNull(comlogProject.bannedAt)),
        desc(comlogProject.createdAt),
        desc(comlogProject.id),
      )
      .limit(ADMIN_PAGE_SIZE)
      .offset((Math.max(1, page) - 1) * ADMIN_PAGE_SIZE),
  ]);

  return { total: totals.total, rows };
};

export type ComlogBanResult = 'banned' | 'unbanned' | 'not_found';

const ACTION_BY_BAN = {
  ban: 'comlog.ban',
  unban: 'comlog.unban',
} as const;

/**
 * 프로젝트 숨기기·해제 (게시글 밴과 같은 구조)
 * - 권한 확인(requireAdmin) → 갱신 → 감사 기록 → 공개 화면·사이트맵 재검증
 * - ban: 처음 숨긴 시각은 유지하고 사유만 갱신, unban: 시각과 사유를 비움
 * - 사유 검증은 parseComlogBanInput 이 먼저 끝낸 값만 받음
 */
export const setComlogProjectBan = async (
  projectId: string,
  action: ComlogBanAction,
  reason: string | null,
  adminId: string,
): Promise<ComlogBanResult> => {
  await requireAdmin(ACTION_BY_BAN[action]);

  const values =
    action === 'ban'
      ? {
          bannedAt: sql`coalesce(${comlogProject.bannedAt}, now())`,
          banReason: reason,
        }
      : { bannedAt: null, banReason: null };

  const rows = await db
    .update(comlogProject)
    .set(values)
    .where(eq(comlogProject.id, projectId))
    .returning({ id: comlogProject.id });

  if (rows.length === 0) {
    return 'not_found';
  }

  await logAdminAction({
    adminId,
    action: ACTION_BY_BAN[action],
    targetType: 'comlog_project',
    targetId: projectId,
    detail: reason ? { reason } : {},
  });
  revalidateComlogPages();

  return action === 'ban' ? 'banned' : 'unbanned';
};
