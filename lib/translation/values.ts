import type { JSONContent } from '@tiptap/core';
import { extractPostExcerpt } from '@/lib/posts/post-content';
import { createPostSlug } from '@/lib/posts/post-path';
import { extractDraftTitle } from '@/lib/studio/draft-content';

/**
 * 번역된 본문에서 번역 행의 제목·slug·요약 (게시 액션과 같은 규칙)
 * - comdraft-lambda 의 src/translation/text.ts 와 같은 결과를 내야 함
 * - 제목이 비면 null (번역 결과로 쓸 수 없음)
 */
export const buildTranslatedValues = (content: JSONContent) => {
  const title = extractDraftTitle(content);

  if (!title) {
    return null;
  }

  return {
    title,
    slug: createPostSlug(title),
    excerpt: extractPostExcerpt(content),
  };
};
