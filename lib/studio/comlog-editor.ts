import 'server-only';
import { eq } from 'drizzle-orm';
import { getAutoDraftSetting } from '@/lib/auto-draft/store';
import { getComlogProject } from '@/lib/comlog/store';
import {
  shouldRecommendPreset,
  type ComlogVisibility,
} from '@/lib/comlog/rules';
import { db } from '@/lib/db';
import { githubRepository, image } from '@/lib/db/schema';
import type { ComlogProjectStatus } from '@/lib/db/schema/comlog';
import { getImagePublicUrl } from '@/lib/images/rules';
import { getPublishAuthor, type PublishAuthor } from '@/lib/studio/queries';
import { getSupabaseUrl } from '@/lib/supabase/server';

/**
 * 스튜디오 프로젝트 소개 편집 화면에 넘길 값 (comlog 를 켠 적이 없으면 null)
 */
export interface ComlogEditorData {
  project: {
    id: string;
    slug: string;
    name: string;
    intro: string;
    status: ComlogProjectStatus;
    techStack: string[];
    // 직접 올린 대표 이미지 주소 (없으면 이름으로 만든 자동 이미지)
    coverUrl: string | null;
    showGithubLink: boolean;
    demoUrl: string | null;
    visibility: ComlogVisibility;
    enabled: boolean;
    // 관리자가 숨긴 프로젝트 (사유는 작성자에게 보여 줌)
    isHidden: boolean;
    banReason: string | null;
  };
  // 비공개 저장소면 GitHub 링크를 켤 수 없음
  isPrivateRepository: boolean;
  // 자동 초안 프리셋이 짧아 회차 품질 안내를 보일지
  recommendPreset: boolean;
  author: PublishAuthor;
}

/**
 * 자동 초안 프리셋이 비었거나 짧아 회차 품질 안내를 보일지 (소개 편집·회차 작성 화면 공통, 설계 §7)
 */
export const getRecommendPreset = async (
  userId: string,
  repositoryId: string,
): Promise<boolean> =>
  shouldRecommendPreset(
    (await getAutoDraftSetting(userId, repositoryId))?.prompt ?? '',
  );

// 이미지 주소는 경로만 저장하므로 공개 주소로 바꿈
const getCoverUrl = async (imageId: string | null) => {
  if (!imageId) {
    return null;
  }

  const [row] = await db
    .select({ path: image.path })
    .from(image)
    .where(eq(image.id, imageId))
    .limit(1);

  return row ? getImagePublicUrl(getSupabaseUrl(), row.path) : null;
};

/**
 * 소개 편집 화면 값
 * - 저장소 공개 여부는 화면을 열 때 GitHub 와 맞춘 뒤 읽어야 하므로 캐시된 저장소 조회를 쓰지 않음
 */
export const getComlogEditorData = async (
  userId: string,
  repositoryId: string,
): Promise<ComlogEditorData | null> => {
  const project = await getComlogProject(userId, repositoryId);

  if (!project) {
    return null;
  }

  const [[repository], coverUrl, recommendPreset, author] = await Promise.all([
    db
      .select({ isPrivate: githubRepository.isPrivate })
      .from(githubRepository)
      .where(eq(githubRepository.id, repositoryId))
      .limit(1),
    getCoverUrl(project.coverImageId),
    getRecommendPreset(userId, repositoryId),
    getPublishAuthor(userId, {
      mode: project.authorDisplay,
      nickname: project.authorNickname,
      showProfile: project.showAuthorProfile,
    }),
  ]);

  return {
    project: {
      id: project.id,
      slug: project.slug,
      name: project.name,
      intro: project.intro,
      status: project.status,
      techStack: project.techStack,
      coverUrl,
      showGithubLink: project.showGithubLink,
      demoUrl: project.demoUrl,
      visibility: project.visibility,
      enabled: project.enabled,
      isHidden: project.bannedAt !== null,
      banReason: project.banReason,
    },
    isPrivateRepository: repository?.isPrivate ?? true,
    recommendPreset,
    author,
  };
};
