'use server';

import { requireSession } from '@/lib/auth/session';
import { isPostId } from '@/lib/posts/post-id';
import {
  getPostTranslationStatus,
  requestPostTranslation,
  type PostTranslationStatus,
  type TranslationRequestResult,
} from '@/lib/translation/request';

/**
 * 스튜디오의 번역 다시 요청과 상태 조회
 * - 세션 사용자의 글만 (남의 글은 not_found / null)
 * - 서버 액션 인자는 신뢰하지 않으므로 글 id 형식부터 확인
 */
export async function requestTranslation(
  postId: string,
): Promise<TranslationRequestResult> {
  const { user } = await requireSession();

  if (typeof postId !== 'string' || !isPostId(postId)) {
    return { status: 'rejected', code: 'not_found' };
  }

  return requestPostTranslation(user.id, postId);
}

export async function readTranslationStatus(
  postId: string,
): Promise<PostTranslationStatus[] | null> {
  const { user } = await requireSession();

  if (typeof postId !== 'string' || !isPostId(postId)) {
    return null;
  }

  return getPostTranslationStatus(user.id, postId);
}
