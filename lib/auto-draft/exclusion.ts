import { eq, type SQL } from 'drizzle-orm';
import type { ExcludedCommitReason } from '@/lib/db/schema/auto-draft';
import { repositoryExcludedCommit } from '@/lib/db/schema/auto-draft';

/**
 * 제외 목록 기록 규칙 (순수)
 */

// 같은 SHA 를 한 문장에 두 번 넣으면 ON CONFLICT DO UPDATE 가 거부되므로 중복을 없앰 (순서 유지)
export const uniqueShas = (shas: readonly string[]): string[] =>
  Array.from(new Set(shas));

/**
 * 이미 제외 목록에 있는 커밋의 사유를 덮어쓸 조건 (null 이면 덮어쓰지 않음)
 * - 밀린 커밋(backlog)만 사용자가 직접 제외하면 'user' 로 바뀜 (경계가 이미 지나가 있어 제외 취소 시 행 삭제로 충분)
 * - force_push 등 나머지는 그대로 둠
 */
export const overwriteWhere = (reason: ExcludedCommitReason): SQL | null =>
  reason === 'user' ? eq(repositoryExcludedCommit.reason, 'backlog') : null;
