import 'server-only';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { recordBacklog } from '@/lib/auto-draft/store';
import { db } from '@/lib/db';
import { draftPrompt } from '@/lib/db/schema';
import type {
  DraftPromptSource,
  DraftPromptStatus,
} from '@/lib/db/schema/draft';
import type { DraftKind } from '@/lib/studio/options';

/**
 * 시작 뒤에 실패한 회차 작업의 커밋을 밀린 커밋(backlog)으로 남김
 */

// 밀린 커밋 중 아직 회차 작업에 쓰이지 않은 것의 수 (스튜디오 회차 사이드바 상단 표시)
export const countOpenBacklog = (
  backlog: readonly string[],
  comlogUsed: ReadonlySet<string>,
): number => backlog.filter((sha) => !comlogUsed.has(sha)).length;

export interface FailedBacklogFilter {
  draftKind: DraftKind;
  source: DraftPromptSource;
  status: DraftPromptStatus;
  // 경계가 실제로 이 작업의 커밋을 지나간 경우만 (20개에서 잘려 풀려난 작업은 다음 묶음 대상이라 제외)
  boundaryClaimed: boolean;
  // 이미 기록한 작업은 다시 읽지 않음
  backlogRecorded: boolean;
}

// 밀린 커밋으로 옮길 작업의 선택 조건 (DB 조건과 같은 값을 순수 객체로 둠)
export const buildFailedBacklogFilter = (): FailedBacklogFilter => ({
  draftKind: 'comlog',
  source: 'commit_trigger',
  status: 'failed',
  boundaryClaimed: true,
  backlogRecorded: false,
});

export interface BacklogCandidateJob {
  draftKind: DraftKind;
  source: DraftPromptSource;
  status: DraftPromptStatus;
  boundaryClaimed: boolean;
  backlogRecordedAt: Date | null;
}

export const matchesFailedBacklogFilter = (
  job: BacklogCandidateJob,
  filter: FailedBacklogFilter = buildFailedBacklogFilter(),
): boolean =>
  job.draftKind === filter.draftKind &&
  job.source === filter.source &&
  job.status === filter.status &&
  job.boundaryClaimed === filter.boundaryClaimed &&
  (job.backlogRecordedAt === null) === !filter.backlogRecorded;

/**
 * 실패한 회차 트리거 작업의 커밋을 backlog 로 넣고 기록 시각을 남김
 * - 앱이 실패로 바꾼 작업과 Lambda 가 직접 failed 로 남긴 작업 모두, 다음 조회 때 반영
 * - backlog 삽입은 중복을 무시하므로 중간에 끊겨도 다시 불러 안전
 */
export const syncFailedComlogBacklog = async (
  userId: string,
  repositoryId: string,
): Promise<void> => {
  const filter = buildFailedBacklogFilter();
  const rows = await db
    .select({ id: draftPrompt.id, commitShas: draftPrompt.commitShas })
    .from(draftPrompt)
    .where(
      and(
        eq(draftPrompt.userId, userId),
        eq(draftPrompt.repositoryId, repositoryId),
        eq(draftPrompt.kind, 'draft'),
        eq(draftPrompt.draftKind, filter.draftKind),
        eq(draftPrompt.source, filter.source),
        eq(draftPrompt.status, filter.status),
        eq(draftPrompt.boundaryClaimed, filter.boundaryClaimed),
        isNull(draftPrompt.backlogRecordedAt),
      ),
    );

  if (rows.length === 0) return;

  await recordBacklog(
    userId,
    repositoryId,
    Array.from(new Set(rows.flatMap((row) => row.commitShas))),
  );
  await db
    .update(draftPrompt)
    .set({ backlogRecordedAt: new Date() })
    .where(
      inArray(
        draftPrompt.id,
        rows.map((row) => row.id),
      ),
    );
};
