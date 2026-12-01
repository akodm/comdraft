import type { ComlogProjectPatch } from '@/lib/comlog/patch';
import {
  COMLOG_INTRO_MAX_LENGTH,
  COMLOG_NAME_MAX_LENGTH,
  parseDemoUrl,
  type ComlogVisibility,
} from '@/lib/comlog/rules';
import type { ComlogProjectStatus } from '@/lib/db/schema/comlog';
import {
  getNicknameProblem,
  normalizeAuthorNickname,
  type AuthorDisplayDraft,
} from '@/lib/posts/author-display';

/**
 * 스튜디오 프로젝트 소개 편집 입력 → 저장 값 (순수 함수, 서버도 buildProjectUpdate 로 다시 검증)
 * - 화면에서 먼저 막아 어느 칸이 문제인지 알려 주기 위함
 */

export interface ComlogProjectForm {
  name: string;
  intro: string;
  status: ComlogProjectStatus;
  techStack: string[];
  githubLinkVisible: boolean;
  // 입력 중인 원문 (비우면 지움)
  demoUrl: string;
  visibility: ComlogVisibility;
  author: AuthorDisplayDraft;
}

export type ComlogFormProblem = 'name' | 'intro' | 'demo_url' | 'nickname';

export type ComlogFormResult =
  | { status: 'ok'; patch: ComlogProjectPatch }
  | { status: 'invalid'; problem: ComlogFormProblem };

const codePointLength = (value: string) => [...value].length;

export const toComlogProjectPatch = (
  form: ComlogProjectForm,
  { isPrivateRepository }: { isPrivateRepository: boolean },
): ComlogFormResult => {
  const name = form.name.trim();

  if (
    codePointLength(name) < 1 ||
    codePointLength(name) > COMLOG_NAME_MAX_LENGTH
  ) {
    return { status: 'invalid', problem: 'name' };
  }

  if (codePointLength(form.intro) > COMLOG_INTRO_MAX_LENGTH) {
    return { status: 'invalid', problem: 'intro' };
  }

  const demoUrl = form.demoUrl.trim() ? parseDemoUrl(form.demoUrl) : null;

  if (form.demoUrl.trim() && !demoUrl) {
    return { status: 'invalid', problem: 'demo_url' };
  }

  if (getNicknameProblem(form.author)) {
    return { status: 'invalid', problem: 'nickname' };
  }

  return {
    status: 'ok',
    patch: {
      name,
      intro: form.intro,
      status: form.status,
      techStack: form.techStack,
      // 비공개 저장소는 켤 수 없고, 꺼서 보내면 공개로 바뀐 뒤의 설정까지 바뀌므로 아예 보내지 않음
      ...(isPrivateRepository
        ? {}
        : { githubLinkVisible: form.githubLinkVisible }),
      demoUrl,
      visibility: form.visibility,
      authorDisplay: {
        mode: form.author.mode,
        nickname:
          form.author.mode === 'nickname'
            ? normalizeAuthorNickname(form.author.nickname)
            : null,
        showProfile: form.author.showProfile,
      },
    },
  };
};
