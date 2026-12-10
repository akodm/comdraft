import {
  COMLOG_INTRO_MAX_LENGTH,
  COMLOG_MAX_TECH,
  COMLOG_NAME_MAX_LENGTH,
  parseDemoUrl,
  removeTech,
} from '@/lib/comlog/rules';
import type { ComlogVisibility } from '@/lib/comlog/rules';
import {
  COMLOG_PROJECT_STATUSES,
  type ComlogProjectRow,
  type ComlogProjectStatus,
} from '@/lib/db/schema/comlog';
import { isUuid } from '@/lib/images/rules';
import { parseAuthorDisplay } from '@/lib/posts/author-display';
import { createPostSlug } from '@/lib/posts/post-path';
import { normalizeTag } from '@/lib/posts/tags';

/**
 * 프로젝트 수정 입력 검증 (순수 함수)
 * - 서버 액션 인자는 신뢰하지 않으므로 모든 값을 여기서 확인함
 * - 대표 이미지 소유 확인처럼 DB 가 필요한 검증은 store 에서 따로 함
 */

const VISIBILITIES: readonly ComlogVisibility[] = [
  'public',
  'unlisted',
  'private',
];

export interface ComlogProjectPatch {
  name?: string;
  intro?: string;
  status?: ComlogProjectStatus;
  techStack?: string[];
  githubLinkVisible?: boolean;
  // 빈 문자열이면 지움
  demoUrl?: string | null;
  visibility?: ComlogVisibility;
  authorDisplay?: unknown;
  coverImageId?: string | null;
}

export type ComlogProjectUpdate = Partial<
  Pick<
    ComlogProjectRow,
    | 'name'
    | 'slug'
    | 'intro'
    | 'status'
    | 'techStack'
    | 'removedTech'
    | 'showGithubLink'
    | 'demoUrl'
    | 'visibility'
    | 'authorDisplay'
    | 'authorNickname'
    | 'showAuthorProfile'
    | 'coverImageId'
  >
>;

type CurrentProject = Pick<
  ComlogProjectRow,
  'name' | 'techStack' | 'removedTech'
>;

const normalizeStack = (values: unknown): string[] | null => {
  if (!Array.isArray(values)) return null;

  const stack = new Set<string>();

  for (const value of values) {
    if (typeof value !== 'string') return null;

    const tag = normalizeTag(value);

    if (tag) stack.add(tag);
  }

  return stack.size <= COMLOG_MAX_TECH ? [...stack] : null;
};

// 지운 기술은 removed 에 쌓고, 사용자가 다시 넣은 기술은 removed 에서 뺌
const applyTechStack = (
  current: CurrentProject,
  next: string[],
): Pick<ComlogProjectUpdate, 'techStack' | 'removedTech'> => {
  const kept = new Set(next);
  let removedTech = current.removedTech;

  for (const tag of current.techStack) {
    if (!kept.has(normalizeTag(tag))) {
      removedTech = removeTech([], removedTech, tag).removed;
    }
  }

  return {
    techStack: next,
    removedTech: removedTech.filter((tag) => !kept.has(tag)),
  };
};

const isOneOf = <T extends string>(
  values: readonly T[],
  value: unknown,
): value is T => values.some((item) => item === value);

/** 서버 액션 인자는 아무 값이나 올 수 있으므로 객체(배열 제외)만 수정 입력으로 받음 */
export const isProjectPatch = (value: unknown): value is ComlogProjectPatch =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** 올바르지 않은 값이 하나라도 있으면 null (부분 저장 없음) */
export function buildProjectUpdate(
  current: CurrentProject,
  patch: ComlogProjectPatch,
): ComlogProjectUpdate | null {
  if (!isProjectPatch(patch)) return null;

  const update: ComlogProjectUpdate = {};

  if (patch.name !== undefined) {
    const name = typeof patch.name === 'string' ? patch.name.trim() : '';
    const length = [...name].length;

    if (length < 1 || length > COMLOG_NAME_MAX_LENGTH) return null;

    if (name !== current.name) {
      update.name = name;
      update.slug = createPostSlug(name);
    }
  }

  if (patch.intro !== undefined) {
    if (
      typeof patch.intro !== 'string' ||
      [...patch.intro].length > COMLOG_INTRO_MAX_LENGTH
    ) {
      return null;
    }

    update.intro = patch.intro;
  }

  if (patch.status !== undefined) {
    if (!isOneOf(COMLOG_PROJECT_STATUSES, patch.status)) return null;

    update.status = patch.status;
  }

  if (patch.techStack !== undefined) {
    const next = normalizeStack(patch.techStack);

    if (!next) return null;

    Object.assign(update, applyTechStack(current, next));
  }

  if (patch.githubLinkVisible !== undefined) {
    if (typeof patch.githubLinkVisible !== 'boolean') return null;

    update.showGithubLink = patch.githubLinkVisible;
  }

  if (patch.demoUrl !== undefined) {
    const raw = patch.demoUrl;
    const cleared = raw === null || (typeof raw === 'string' && !raw.trim());
    const demoUrl = cleared ? null : parseDemoUrl(raw);

    if (!cleared && !demoUrl) return null;

    update.demoUrl = demoUrl;
  }

  if (patch.visibility !== undefined) {
    if (!isOneOf(VISIBILITIES, patch.visibility)) return null;

    update.visibility = patch.visibility;
  }

  if (patch.authorDisplay !== undefined) {
    const author = parseAuthorDisplay(patch.authorDisplay);

    if (!author) return null;

    update.authorDisplay = author.mode;
    update.authorNickname = author.nickname;
    update.showAuthorProfile = author.showProfile;
  }

  if (patch.coverImageId !== undefined) {
    // 이미지 id 는 UUID (빈 문자열 등은 소유 확인을 건너뛰고 DB 오류가 나므로 여기서 거부)
    if (patch.coverImageId !== null && !isUuid(patch.coverImageId)) {
      return null;
    }

    update.coverImageId = patch.coverImageId;
  }

  return update;
}
