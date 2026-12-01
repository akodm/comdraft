import { eq, type SQL } from 'drizzle-orm';
import { post } from '@/lib/db/schema';

/**
 * 일반 게시글 조건 (post.kind = 'post')
 * - comlog 회차도 post 테이블에 있어서, 게시글 목록·사이트맵·상세·집계는 모두 이 조건으로 거른다
 * - 한 곳에서만 정의해 새 조회가 생겨도 같은 조건을 쓰게 함
 */
export const regularPostCondition = (): SQL => eq(post.kind, 'post');

/** 관리자 조회의 종류 필터 (all 이면 거르지 않음) */
export type AdminPostKindFilter = 'post' | 'comlog' | 'all';

export const adminKindCondition = (
  kind: AdminPostKindFilter,
): SQL | undefined => (kind === 'all' ? undefined : eq(post.kind, kind));
