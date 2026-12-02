// comlog 공개 주소(`/comlog/{slug}-{projectId}/{slug}-{postId}`) 생성과 파싱.
// 로케일 접두사는 붙이지 않는다(링크 컴포넌트가 붙임). 스튜디오(클라이언트)도 쓰므로 server-only 를 붙이지 않는다.

import { isUuid } from '@/lib/images/rules';
import { getPostPath, parsePostPath } from '@/lib/posts/post-path';

export const COMLOG_PATH = '/comlog';

const SEPARATOR = '-';

// 프로젝트 id 는 UUID(36자)라 그 안에도 `-` 가 있음: 마지막 `-` 가 아니라 끝 36자로 나눈다
const UUID_LENGTH = 36;

interface PathTarget {
  id: string;
  slug: string;
}

const joinSegment = ({ id, slug }: PathTarget) =>
  slug ? `${slug}${SEPARATOR}${id}` : id;

// 게시글 주소 조각 규칙(`slug-id`)은 게시글 주소에서 그대로 가져옴
const entrySegment = (entry: PathTarget) =>
  getPostPath(entry).slice('/posts/'.length);

/**
 * 작성자 본인이 쓰는 프로젝트 바로가기 주소 (대시보드 카드)
 * - 작성자는 비공개 프로젝트도 볼 수 있으므로 공개 범위는 보지 않음
 * - comlog 를 켠 적이 없거나, 꺼져 있거나, 관리자가 숨긴 프로젝트는 작성자에게도 404 라 null
 */
export const getOwnerComlogPath = (
  project: (PathTarget & { enabled: boolean; bannedAt: Date | null }) | null,
): string | null =>
  project && project.enabled && project.bannedAt === null
    ? getComlogProjectPath(project)
    : null;

/** 프로젝트 페이지의 로케일 없는 주소. slug 가 비면 ID 만 쓴다. */
export const getComlogProjectPath = (project: PathTarget): string =>
  `${COMLOG_PATH}/${joinSegment(project)}`;

/** 회차 상세의 로케일 없는 주소 (프로젝트 주소 뒤에 게시글 주소 조각) */
export const getComlogEntryPath = (
  project: PathTarget,
  entry: PathTarget,
): string => `${getComlogProjectPath(project)}/${entrySegment(entry)}`;

/** 헤더나 절대 주소에 쓸 수 있도록 slug 를 퍼센트 인코딩한 프로젝트 주소 (리다이렉트, 대표 주소용) */
export const getEncodedComlogProjectPath = (project: PathTarget): string =>
  `${COMLOG_PATH}/${encodeURIComponent(joinSegment(project))}`;

/** 퍼센트 인코딩한 회차 주소 (리다이렉트, 대표 주소, 사이트맵용) */
export const getEncodedComlogEntryPath = (
  project: PathTarget,
  entry: PathTarget,
): string =>
  `${getEncodedComlogProjectPath(project)}/${encodeURIComponent(entrySegment(entry))}`;

/**
 * URL 디코드된 프로젝트 주소 조각을 slug 와 ID 로 나눈다.
 * 끝 36자가 UUID 가 아니거나, 앞에 slug 가 있는데 `-` 로 이어지지 않으면 null.
 */
export const parseComlogProjectPath = (segment: string): PathTarget | null => {
  if (isUuid(segment)) {
    return { id: segment, slug: '' };
  }

  const id = segment.slice(-UUID_LENGTH);
  const head = segment.slice(0, -UUID_LENGTH);

  if (!isUuid(id) || !head.endsWith(SEPARATOR)) {
    return null;
  }

  const slug = head.slice(0, -SEPARATOR.length);

  return slug ? { id, slug } : null;
};

/** URL 디코드된 회차 주소 조각 (게시글 주소 조각과 같은 규칙) */
export const parseComlogEntrySegment = (segment: string): PathTarget | null =>
  parsePostPath(segment);

// 라우트 params 는 퍼센트 인코딩된 채로 오므로 디코드 후 파싱 (잘못된 인코딩이면 null)
const decodeThen =
  (parse: (segment: string) => PathTarget | null) =>
  (raw: string): PathTarget | null => {
    try {
      return parse(decodeURIComponent(raw));
    } catch {
      return null;
    }
  };

/** 라우트 params 의 프로젝트 조각 (인코딩된 그대로) */
export const parseComlogProjectParam = decodeThen(parseComlogProjectPath);

/** 라우트 params 의 회차 조각 (인코딩된 그대로) */
export const parseComlogEntryParam = decodeThen(parseComlogEntrySegment);
