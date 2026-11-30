import { isGithubAvatar } from '@/lib/posts/avatar';
import { getGithubProfileUrl } from '@/lib/posts/github-profile';

// 작성자 표시 방식 ('GitHub 이름' | 'GitHub 아이디' | '별명')
// - 게시 창(클라이언트)도 쓰므로 DB 스키마가 아니라 여기에 둠 (스키마는 타입만 가져감)
export const AUTHOR_DISPLAY_MODES = ['name', 'login', 'nickname'] as const;
export type AuthorDisplayMode = (typeof AUTHOR_DISPLAY_MODES)[number];

/**
 * 게시글 작성자 표시 규칙 (게시할 때 글마다 고름, 순수 함수)
 * - mode: GitHub 이름 / GitHub 아이디 / 직접 정한 별명
 * - showProfile: GitHub 프로필 사진과 프로필 링크를 함께 보일지
 */
export interface AuthorDisplaySettings {
  mode: AuthorDisplayMode;
  // mode 가 'nickname' 일 때만 값이 있음
  nickname: string | null;
  showProfile: boolean;
}

// 기존 글과 처음 게시하는 사용자의 기본값 (기능 추가 전 화면과 같음)
export const DEFAULT_AUTHOR_DISPLAY: AuthorDisplaySettings = {
  mode: 'name',
  nickname: null,
  showProfile: true,
};

export const AUTHOR_NICKNAME_MAX_LENGTH = 30;

// 제어 문자, 폭 없는 문자, 글자 방향을 바꾸는 문자 (다른 이름처럼 보이게 꾸미는 데 쓰일 수 있음)
const DISALLOWED_NICKNAME_CHARS =
  /[\p{Cc}\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/u;

// 별명 정리: 앞뒤 공백 제거, 안쪽 연속 공백은 하나로 (올바르지 않으면 null)
export const normalizeAuthorNickname = (value: unknown): string | null => {
  if (typeof value !== 'string' || DISALLOWED_NICKNAME_CHARS.test(value)) {
    return null;
  }

  const nickname = value.trim().replace(/\s+/g, ' ');
  const length = [...nickname].length;

  return length > 0 && length <= AUTHOR_NICKNAME_MAX_LENGTH ? nickname : null;
};

const isAuthorDisplayMode = (value: unknown): value is AuthorDisplayMode =>
  AUTHOR_DISPLAY_MODES.some((mode) => mode === value);

// 클라이언트가 보낸 표시 설정 확인 (서버 액션 인자는 신뢰하지 않음, 올바르지 않으면 null)
export const parseAuthorDisplay = (
  value: unknown,
): AuthorDisplaySettings | null => {
  if (typeof value !== 'object' || value === null) {
    return null;
  }

  const { mode, nickname, showProfile } = value as Record<string, unknown>;

  if (!isAuthorDisplayMode(mode) || typeof showProfile !== 'boolean') {
    return null;
  }

  if (mode !== 'nickname') {
    return { mode, nickname: null, showProfile };
  }

  const normalized = normalizeAuthorNickname(nickname);

  return normalized ? { mode, nickname: normalized, showProfile } : null;
};

// 작성자의 GitHub 정보 (user 테이블)
export interface AuthorIdentity {
  name: string;
  githubLogin: string | null;
  image: string | null;
}

// 글에 보이는 작성자 (image·profileUrl 이 null 이면 그리지 않음)
export interface PostAuthor {
  name: string;
  image: string | null;
  profileUrl: string | null;
}

const pickName = (
  identity: AuthorIdentity,
  { mode, nickname }: AuthorDisplaySettings,
): string => {
  if (mode === 'nickname' && nickname) return nickname;
  // 아이디를 아직 채우지 못한 기존 사용자는 이름으로 대신
  if (mode === 'login' && identity.githubLogin) return identity.githubLogin;

  return identity.name;
};

// 표시 설정을 적용한 작성자 (글 상세, 검색용 메타데이터, OG 이미지가 같은 값을 씀)
export const resolvePostAuthor = (
  identity: AuthorIdentity,
  settings: AuthorDisplaySettings,
): PostAuthor => ({
  name: pickName(identity, settings),
  image:
    settings.showProfile && isGithubAvatar(identity.image)
      ? identity.image
      : null,
  profileUrl: settings.showProfile
    ? getGithubProfileUrl(identity.githubLogin)
    : null,
});

// 게시 창이 들고 있는 작성자 표시 입력값 (별명은 입력 중인 원문)
export interface AuthorDisplayDraft {
  mode: AuthorDisplayMode;
  nickname: string;
  showProfile: boolean;
}

// 저장된 설정을 게시 창 입력값으로 (별명이 없으면 빈 칸)
export const toAuthorDisplayDraft = (
  settings: AuthorDisplaySettings,
): AuthorDisplayDraft => ({ ...settings, nickname: settings.nickname ?? '' });

// 별명 방식인데 별명이 비었거나 올바르지 않음 (게시 불가)
export const getNicknameProblem = (
  value: AuthorDisplayDraft,
): 'empty' | 'invalid' | null => {
  if (value.mode !== 'nickname') return null;
  if (value.nickname.trim() === '') return 'empty';

  return normalizeAuthorNickname(value.nickname) ? null : 'invalid';
};
