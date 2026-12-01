'use server';

import { revalidatePath } from 'next/cache';
import { requireSession } from '@/lib/auth/session';
import { getAutoDraftSetting } from '@/lib/auto-draft/store';
import {
  disableComlog,
  enableComlog,
  getComlogProject,
  refreshProjectRepoPrivacy,
  updateComlogProject,
  type ComlogProjectPatch,
} from '@/lib/comlog/store';
import { LOCALES, localizePath } from '@/lib/i18n/config';
import { reportError } from '@/lib/observability/report-error';
import { revalidateSitemap } from '@/lib/seo/revalidate-sitemap';
import { getStudioRepository } from '@/lib/studio/queries';

// comlog 공개 화면 캐시 비우기: /comlog 아래(목록·프로젝트·회차)를 모든 로케일에서 한 번에
const revalidateComlogPages = () => {
  for (const locale of LOCALES) {
    revalidatePath(localizePath(locale, '/comlog'), 'layout');
  }

  revalidateSitemap();
};

export type ToggleComlogResult =
  | { status: 'ok'; enabled: boolean }
  | { status: 'not_found' | 'github_unavailable' };

/**
 * 저장소 설정: comlog 켜기/끄기
 * - 처음 켤 때는 GitHub 에서 저장소 정보를 가져오므로 실패하면 github_unavailable
 * - 켜고 끌 때 공개 화면과 사이트맵을 비움 (끄면 공개 화면에서 사라짐)
 */
export async function toggleComlog(
  repositoryId: string,
  enabled: boolean,
): Promise<ToggleComlogResult> {
  const { user } = await requireSession();
  const repository = await getStudioRepository(user.id, repositoryId);

  if (!repository || typeof enabled !== 'boolean') {
    return { status: 'not_found' };
  }

  if (enabled) {
    try {
      await enableComlog(user.id, repository.id);
    } catch (error) {
      reportError(error, 'comlog.enable', { repositoryId });

      return { status: 'github_unavailable' };
    }
  } else {
    await disableComlog(user.id, repository.id);
  }

  revalidateComlogPages();

  return { status: 'ok', enabled };
}

/**
 * 프로젝트 소개 저장 (본인 저장소의 프로젝트만)
 * - GitHub 링크 켜기는 저장소 공개 여부로 검증하므로 먼저 공개 여부를 최신으로 맞춤
 */
export async function saveComlogProject(
  repositoryId: string,
  patch: ComlogProjectPatch,
): Promise<'ok' | 'not_found' | 'invalid'> {
  const { user } = await requireSession();
  const repository = await getStudioRepository(user.id, repositoryId);

  if (!repository) {
    return 'not_found';
  }

  await refreshProjectRepoPrivacy(user.id, repository.id);

  const result = await updateComlogProject(user.id, repository.id, patch);

  if (result === 'ok') {
    revalidateComlogPages();
  }

  return result;
}

export type ComlogPanelState =
  | {
      status: 'ok';
      enabled: boolean;
      project: Awaited<ReturnType<typeof getComlogProject>>;
      // 자동 초안 프리셋 길이 (권장 문구 표시 판정용)
      presetLength: number;
    }
  | { status: 'not_found' };

/**
 * 저장소 설정: comlog 패널 상태 (켜짐 여부, 프로젝트, 프리셋 길이)
 */
export async function getComlogPanelState(
  repositoryId: string,
): Promise<ComlogPanelState> {
  const { user } = await requireSession();
  const repository = await getStudioRepository(user.id, repositoryId);

  if (!repository) {
    return { status: 'not_found' };
  }

  const [project, setting] = await Promise.all([
    getComlogProject(user.id, repository.id),
    getAutoDraftSetting(user.id, repository.id),
  ]);

  return {
    status: 'ok',
    enabled: project?.enabled ?? false,
    project,
    presetLength: setting?.prompt.trim().length ?? 0,
  };
}
