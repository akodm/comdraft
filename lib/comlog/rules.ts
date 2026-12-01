import { normalizeTag } from '@/lib/posts/tags';

export type ComlogVisibility = 'public' | 'unlisted' | 'private';

// 프로젝트 기술 스택 최대 개수 (게시글 태그 10개와 별개)
export const COMLOG_MAX_TECH = 20;
export const COMLOG_MAX_DEMO_URL_LENGTH = 2048;
// 프로젝트 이름·소개 길이 (코드 포인트 기준, 서버 검증과 편집 화면이 같이 씀)
export const COMLOG_NAME_MAX_LENGTH = 60;
export const COMLOG_INTRO_MAX_LENGTH = 2000;

export interface ComlogAccess {
  enabled: boolean;
  bannedAt: Date | null;
  ownerId: string;
  projectVisibility: ComlogVisibility;
}

interface EntryAccess {
  visibility: ComlogVisibility;
  bannedAt: Date | null;
}

// 더 좁은 쪽을 따름: 프로젝트가 비공개면 회차가 public 이어도 비공개
const RANK: Record<ComlogVisibility, number> = {
  public: 0,
  unlisted: 1,
  private: 2,
};

export const effectiveVisibility = (
  project: ComlogVisibility,
  entry: ComlogVisibility,
): ComlogVisibility => (RANK[project] >= RANK[entry] ? project : entry);

// 공개 화면 기준: 꺼짐·밴이면 작성자에게도 보이지 않음
const isLive = (access: ComlogAccess): boolean =>
  access.enabled && access.bannedAt === null;

const canSee = (
  visibility: ComlogVisibility,
  ownerId: string,
  viewerId: string | null,
): boolean => visibility !== 'private' || viewerId === ownerId;

export const canViewProject = (
  access: ComlogAccess,
  viewerId: string | null,
): boolean =>
  isLive(access) && canSee(access.projectVisibility, access.ownerId, viewerId);

export const canViewEntry = (
  access: ComlogAccess,
  entry: EntryAccess,
  viewerId: string | null,
): boolean =>
  isLive(access) &&
  entry.bannedAt === null &&
  canSee(
    effectiveVisibility(access.projectVisibility, entry.visibility),
    access.ownerId,
    viewerId,
  );

// 목록·사이트맵 노출: 실효 public 일 때만
export const isListedEntry = (
  access: ComlogAccess,
  entry: EntryAccess,
): boolean =>
  isLive(access) &&
  entry.bannedAt === null &&
  effectiveVisibility(access.projectVisibility, entry.visibility) === 'public';

// 회차 상세의 검색 색인 대상: 목록에 오르는 회차만
export const isIndexable = (
  access: ComlogAccess,
  entry: EntryAccess,
): boolean => isListedEntry(access, entry);

/**
 * 프로젝트 페이지의 검색 색인·사이트맵 대상 (/comlog 목록 규칙과 같음, 설계 §10)
 * - 공개 프로젝트라도 목록에 오를 회차가 하나도 없으면 제외
 *   (켜자마자 기본 공개라, 아무것도 게시하기 전에 저장소 이름·소개·언어가 검색에 노출되지 않게)
 */
export const isIndexableProject = (
  access: ComlogAccess,
  listedEntryCount: number,
): boolean =>
  isLive(access) &&
  access.projectVisibility === 'public' &&
  listedEntryCount > 0;

// 기술 스택 병합: 사용자가 뺀 것은 다시 넣지 않고, 기존 순서 뒤에 새 것을 붙임
export const mergeTechStack = (
  stack: string[],
  removed: string[],
  added: string[],
): string[] => {
  const excluded = new Set(removed.map(normalizeTag));
  const result = new Set<string>();

  for (const value of [...stack, ...added]) {
    if (result.size >= COMLOG_MAX_TECH) {
      break;
    }

    const tag = normalizeTag(value);

    if (tag && !excluded.has(tag)) {
      result.add(tag);
    }
  }

  return [...result];
};

export const removeTech = (
  stack: string[],
  removed: string[],
  tag: string,
): { stack: string[]; removed: string[] } => {
  const target = normalizeTag(tag);

  return {
    stack: stack.filter((item) => normalizeTag(item) !== target),
    removed:
      !target || removed.includes(target) ? removed : [...removed, target],
  };
};

// 언어별 바이트 수 → 많은 순 상위 count 개 (태그 규칙으로 정규화)
export const topLanguages = (
  languages: Record<string, number>,
  count = 3,
): string[] => {
  const result: string[] = [];

  for (const [name] of Object.entries(languages).sort((a, b) => b[1] - a[1])) {
    const tag = normalizeTag(name);

    if (tag && !result.includes(tag)) {
      result.push(tag);
    }

    if (result.length >= count) {
      break;
    }
  }

  return result;
};

// 비공개 저장소는 설정과 무관하게 GitHub 링크를 노출하지 않음
export const showGithubLink = (
  project: { showGithubLink: boolean },
  repo: { isPrivate: boolean },
): boolean => project.showGithubLink && !repo.isPrivate;

// 데모 URL: http/https 만 허용 (javascript: 등 차단)
export const parseDemoUrl = (value: unknown): string | null => {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();

  if (!trimmed || trimmed.length > COMLOG_MAX_DEMO_URL_LENGTH) {
    return null;
  }

  try {
    const { protocol } = new URL(trimmed);

    return protocol === 'http:' || protocol === 'https:' ? trimmed : null;
  } catch {
    return null;
  }
};

// 프리셋(자동 초안 요청 문구)이 이 길이 미만이면 회차 품질 안내를 보임
export const COMLOG_PRESET_RECOMMENDED_LENGTH = 100;

export const shouldRecommendPreset = (prompt: string): boolean =>
  prompt.trim().length < COMLOG_PRESET_RECOMMENDED_LENGTH;
