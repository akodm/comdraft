import { parseDemoUrl, topLanguages } from '@/lib/comlog/rules';
import type { ComlogProjectRow } from '@/lib/db/schema/comlog';
import { createPostSlug } from '@/lib/posts/post-path';

/**
 * 저장소 정보로 프로젝트 초기값을 만드는 순수 함수
 * - GitHub 조회(server-only)와 분리해 테스트에서 바로 불러올 수 있게 함
 */

export interface RepoSnapshot {
  name: string;
  description: string | null;
  homepage: string | null;
  isPrivate: boolean;
  // 언어 이름 → 바이트 수
  languages: Record<string, number>;
}

export const buildInitialProject = (
  snapshot: RepoSnapshot,
): Pick<
  ComlogProjectRow,
  'name' | 'slug' | 'intro' | 'demoUrl' | 'techStack' | 'visibility'
> => ({
  // 저장소 정보로 채운 소개를 다듬기 전에는 남에게 보이지 않게 비공개로 시작 (공개는 사용자가 직접)
  visibility: 'private',
  name: snapshot.name,
  slug: createPostSlug(snapshot.name),
  intro: snapshot.description ?? '',
  demoUrl: parseDemoUrl(snapshot.homepage),
  techStack: topLanguages(snapshot.languages),
});
