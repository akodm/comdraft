import type { DraftKind } from '@/lib/studio/options';
import type { TranslationErrorCode } from '@/lib/translation/contract';

// 게시 결과에 붙는 번역 요청 결과 (요청하지 않았으면 null)
export type PublishTranslationOutcome =
  | 'requested'
  | TranslationErrorCode
  | null;

type RequestTranslation = (
  userId: string,
  postId: string,
) => Promise<
  { status: 'requested' } | { status: 'rejected'; code: TranslationErrorCode }
>;

/**
 * 게시가 끝난 뒤 번역 요청 (게시 결과와 분리: 무엇이 실패해도 게시는 그대로)
 * - 일반 글이고 작성자가 번역을 골랐을 때만 (회차는 아직 번역하지 않음)
 * - 요청 중 예외는 onError 로 보고하고 runner_unavailable 로 돌려줌
 */
export async function translateAfterPublish(
  request: RequestTranslation,
  input: {
    userId: string;
    postId: string;
    kind: DraftKind;
    translate: boolean;
  },
  onError: (error: unknown) => void,
): Promise<PublishTranslationOutcome> {
  if (!input.translate || input.kind !== 'post') {
    return null;
  }

  try {
    const result = await request(input.userId, input.postId);

    return result.status === 'requested' ? 'requested' : result.code;
  } catch (error) {
    onError(error);
    return 'runner_unavailable';
  }
}

/**
 * 게시 뒤 편집기에 머물러 보일 번역 거절 사유 (없으면 null: 게시된 글로 이동)
 * - 요청했거나 번역을 고르지 않았으면 이동하므로 편집기의 번역 상태 줄은 다시 읽지 않음
 *   (이동이 시작된 뒤 부른 서버 액션은 새 주소에서 찾지 못해 실패함)
 */
export const getPublishRejection = (
  outcome: PublishTranslationOutcome,
): TranslationErrorCode | null =>
  outcome === null || outcome === 'requested' ? null : outcome;
