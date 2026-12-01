import type { ExcludedCommitReason } from '@/lib/db/schema/auto-draft';

/**
 * 이미 제외 목록에 있는 커밋의 사유를 새 사유로 바꿀지
 * - 밀린 커밋(backlog)만 사용자가 직접 제외하면 'user' 로 바뀜 (경계가 이미 지나가 있어 제외 취소 시 행 삭제로 충분)
 * - force_push 등 나머지는 그대로 둠
 */
export const shouldOverwriteExcludedReason = (
  existing: ExcludedCommitReason,
  incoming: ExcludedCommitReason,
): boolean => existing === 'backlog' && incoming === 'user';
