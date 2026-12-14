import 'server-only';
import type { JSONContent } from '@tiptap/core';
import { and, eq, ne, sql } from 'drizzle-orm';
import type { db } from '@/lib/db';
import { postTranslation } from '@/lib/db/schema';
import type { Locale } from '@/lib/i18n/config';

// 게시 트랜잭션 안에서 쓰는 실행기 (db 또는 tx)
type Executor = Pick<typeof db, 'insert' | 'delete'>;

export interface OriginalTranslationValues {
  locale: Locale;
  title: string;
  slug: string;
  excerpt: string;
  content: JSONContent;
}

/**
 * 게시글의 원문 행 쓰기 (게시·다시 게시 트랜잭션 안에서 게시글 행을 쓴 뒤 호출)
 * - 원문 언어가 바뀌었으면 다른 언어의 옛 원문 행을 먼저 지움 (원문 행은 글마다 하나)
 * - 같은 언어에 AI 번역 행이 있었으면 원문 행으로 바꿈
 * - updated_at 은 게시글의 updated_at 과 같은 트랜잭션 시각(now())이라 보정 SQL 이 낡은 행으로 보지 않음
 */
export const writeOriginalTranslation = async (
  tx: Executor,
  postId: string,
  values: OriginalTranslationValues,
): Promise<void> => {
  await tx
    .delete(postTranslation)
    .where(
      and(
        eq(postTranslation.postId, postId),
        eq(postTranslation.origin, 'original'),
        ne(postTranslation.locale, values.locale),
      ),
    );

  const row = {
    title: values.title,
    slug: values.slug,
    excerpt: values.excerpt,
    content: values.content,
    origin: 'original' as const,
    sourceUpdatedAt: null,
  };

  await tx
    .insert(postTranslation)
    .values({ postId, locale: values.locale, ...row })
    .onConflictDoUpdate({
      target: [postTranslation.postId, postTranslation.locale],
      set: { ...row, updatedAt: sql`now()` },
    });
};
