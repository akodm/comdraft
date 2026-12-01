/**
 * 스튜디오에서 고른 커밋 상태 (순수 함수, 레이아웃의 StudioProvider 가 씀)
 * - 고른 커밋은 초안을 옮겨 다녀도 유지되지만, 회차를 열 때 그 회차에 반영한 커밋으로 미리 고른 경우에는
 *   그 회차를 떠나면 비움 (이미 쓴 커밋이 새 회차·다른 초안에 체크된 채 남아 같은 내용이 두 번 쓰이지 않게)
 */

export interface CommitSelection {
  shas: ReadonlySet<string>;
  // 반영한 커밋으로 미리 고른 회차 (없으면 사용자가 직접 고른 선택)
  preselectedDraftId: string | null;
}

export const EMPTY_SELECTION: CommitSelection = {
  shas: new Set(),
  preselectedDraftId: null,
};

/**
 * 회차를 열거나, 연 회차의 반영 커밋이 바뀌었을 때 (다시 작성한 결과 반영)
 * - 반영한 커밋이 없으면(작성 전·작성 중) 고른 커밋을 그대로 둠: 새 회차를 보내고 넘어온 경우 보낸 커밋이 남음
 */
export const enterEntrySelection = (
  selection: CommitSelection,
  draftId: string,
  appliedShas: readonly string[],
): CommitSelection =>
  appliedShas.length === 0
    ? selection
    : { shas: new Set(appliedShas), preselectedDraftId: draftId };

/**
 * 화면이 바뀔 때: 미리 고른 회차가 아닌 곳(다른 초안·새 회차·프로젝트 소개·새 초안)이면 비움
 * - 바뀔 게 없으면 같은 객체 (렌더 중 상태 갱신 판단용)
 */
export const leaveEntrySelection = (
  selection: CommitSelection,
  activeDraftId: string | undefined,
): CommitSelection =>
  selection.preselectedDraftId !== null &&
  selection.preselectedDraftId !== activeDraftId
    ? EMPTY_SELECTION
    : selection;

// 고른 커밋 (subject 가 null 이면 커밋 목록에 아직 불러오지 않은 커밋)
export interface SelectedCommit {
  sha: string;
  subject: string | null;
}

/**
 * 고른 커밋 목록: 작성 요청에 보낼 커밋과 화면에 보일 커밋이 같도록 고른 SHA 전체를 담음
 * - 불러온 커밋은 목록 순서(최신순), 아직 불러오지 않은 커밋(예: 오래된 회차의 반영 커밋)은 뒤에
 *   (목록은 최신순으로 불러오므로 불러오지 않은 커밋이 더 오래된 커밋)
 */
export const listSelectedCommits = (
  commits: ReadonlyArray<{ sha: string; subject: string }>,
  shas: ReadonlySet<string>,
): SelectedCommit[] => {
  const loaded = commits
    .filter(({ sha }) => shas.has(sha))
    .map(({ sha, subject }) => ({ sha, subject }));
  const loadedShas = new Set(loaded.map(({ sha }) => sha));
  const unloaded = [...shas]
    .filter((sha) => !loadedShas.has(sha))
    .map((sha) => ({ sha, subject: null }));

  return [...loaded, ...unloaded];
};

export interface AppliedCommitSummary {
  count: number;
  // 불러온 커밋 중 날짜를 아는 것의 가장 이른·늦은 시각 (ISO, 모르면 null)
  from: string | null;
  to: string | null;
}

/**
 * 회차 위 "커밋 N개 · 날짜 범위" 요약
 * - 커밋 날짜는 저장하지 않으므로 커밋 목록에 불러온 커밋의 날짜로만 범위를 셈 (없으면 개수만)
 */
export const summarizeAppliedCommits = (
  appliedShas: readonly string[],
  commits: ReadonlyArray<{ sha: string; committedAt: string | null }>,
): AppliedCommitSummary => {
  const applied = new Set(appliedShas);
  const times = commits
    .filter(({ sha, committedAt }) => applied.has(sha) && committedAt)
    .map(({ committedAt }) => committedAt as string)
    .sort((a, b) => Date.parse(a) - Date.parse(b));

  return {
    count: applied.size,
    from: times[0] ?? null,
    to: times.at(-1) ?? null,
  };
};
