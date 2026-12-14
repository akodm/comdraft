import { and, eq, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { post, postTranslation } from '@/lib/db/schema';

/**
 * 게시글의 원문 행 조인 조건 (post_translation.post_id = post.id and origin = 'original')
 * - 원문 행은 글마다 하나라 조인해도 행이 늘지 않음
 * - 회차·관리자·스튜디오처럼 원문만 보여 주는 곳은 이 조건으로 원문 행을 붙임
 * - table 은 같은 쿼리에서 여러 번 조인할 때 쓰는 alias
 */
export const originalTranslationOf = (
  table: { postId: AnyPgColumn; origin: AnyPgColumn } = postTranslation,
): SQL => and(eq(table.postId, post.id), eq(table.origin, 'original')) as SQL;
