import { MAX_BAN_REASON_LENGTH } from '@/lib/posts/moderation';

/**
 * comlog 프로젝트 숨기기·해제 입력 검증 (서버 액션용 순수 함수)
 * - 게시글 검수 요청과 같은 규칙: ban 은 앞뒤 공백을 뗀 사유가 1~500자 필수, unban 은 사유를 무시
 */

export type ComlogBanAction = 'ban' | 'unban';

export interface ComlogBanInput {
  action: ComlogBanAction;
  // 해제는 null
  reason: string | null;
}

export const parseComlogBanInput = (
  action: ComlogBanAction,
  reason: string | null | undefined,
): ComlogBanInput | null => {
  if (action === 'unban') {
    return { action, reason: null };
  }

  const trimmed = (reason ?? '').trim();

  if (!trimmed || trimmed.length > MAX_BAN_REASON_LENGTH) {
    return null;
  }

  return { action, reason: trimmed };
};
