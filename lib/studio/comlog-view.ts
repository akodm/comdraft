import type { DraftKind } from '@/lib/studio/options';
import type { StudioDraftSummary } from '@/lib/studio/queries';

/**
 * 스튜디오 comlog 화면 판단 (순수 함수, 클라이언트·서버 공용)
 * - 회차 칸은 프로젝트 소개·새 회차 경로이거나 회차 초안을 볼 때만 나타남
 */

// 저장소별 프로젝트 소개 경로 (로케일 접두사 제외, 새 회차는 뒤에 /new)
export const getStudioComlogPath = (repositoryId: string) =>
  `/dashboard/repositories/${repositoryId}/comlog`;

// 로케일 접두사가 붙어 있어도 저장소 id 바로 뒤 조각이 comlog 인지로 판단
const COMLOG_PATH_PATTERN = /\/dashboard\/repositories\/[^/]+\/comlog(?:\/|$)/;

const compareNewestFirst = (
  a: Pick<StudioDraftSummary, 'id' | 'createdAt'>,
  b: Pick<StudioDraftSummary, 'id' | 'createdAt'>,
) => {
  const diff = b.createdAt.getTime() - a.createdAt.getTime();

  // 같은 시각에 만든 회차(트리거 동시 생성)도 화면마다 순서가 바뀌지 않게 id 로 고정
  return diff !== 0 ? diff : b.id.localeCompare(a.id);
};

/**
 * 초안 목록을 회차와 일반 초안으로 나눔
 * - 회차는 만든 순서의 최신순 (고쳐도 회차 순서가 바뀌지 않게), 일반 초안은 받은 순서(최근 수정순) 그대로
 */
export const splitStudioDrafts = (
  drafts: StudioDraftSummary[],
): { entries: StudioDraftSummary[]; regular: StudioDraftSummary[] } => ({
  entries: drafts
    .filter(({ kind }) => kind === 'comlog')
    .sort(compareNewestFirst),
  regular: drafts.filter(({ kind }) => kind !== 'comlog'),
});

export const isComlogView = (
  pathname: string,
  activeDraft: { kind: DraftKind } | null,
): boolean =>
  COMLOG_PATH_PATTERN.test(pathname) || activeDraft?.kind === 'comlog';

/**
 * 고른 커밋이 회차에 반영한 커밋과 다른지 (보내기 문구를 "고른 커밋으로 다시 작성" 으로 바꿀지)
 * - 반영한 커밋이 없으면(아직 작성 전) 다시 작성이 아니므로 false
 */
export const hasSelectionChanged = (
  selected: ReadonlySet<string>,
  applied: readonly string[],
): boolean => {
  if (applied.length === 0) {
    return false;
  }

  const appliedSet = new Set(applied);

  return (
    selected.size !== appliedSet.size ||
    [...selected].some((sha) => !appliedSet.has(sha))
  );
};
