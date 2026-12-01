import type { ExcludedCommitReason } from '@/lib/db/schema/auto-draft';
import { isMergeCommit, type SkipReason } from '@/lib/auto-draft/batch';
import type { DraftKind } from '@/lib/studio/options';

/**
 * 스튜디오 커밋 줄에 붙이는 자동 초안 표시 계산 (순수 함수)
 */

// 스키마 값과 같음 (backlog 는 제외 목록에 함께 저장되지만 표시는 별도 backlogShas 로 다룸)
export type ExcludedReason = ExcludedCommitReason;

export type CommitMarker =
  | { kind: 'anchor' }
  // position: 묶음 안 순번 (1부터)
  | { kind: 'auto'; position: number }
  | { kind: 'excluded'; reason: ExcludedReason }
  // 이전 자동 초안에 이미 쓴 커밋 (일반 글 화면: commit_trigger 일반 글 작업 기준)
  | { kind: 'consumed' }
  // 회차 화면에서 회차 작업(출처 무관, 실패 제외)에 이미 쓴 커밋
  | { kind: 'comlog_used' }
  // 머지 커밋 (내용이 없어 자동 대상이 아님)
  | { kind: 'not_collected' }
  // 회차를 만들지 못해 밀린 커밋 (아직 회차에 쓰이지 않음)
  | { kind: 'backlog' }
  // 보고 있는 초안의 최근 완료 작업에 쓴 커밋
  | { kind: 'applied' };

export interface MarkerCommit {
  sha: string;
  parentShas: string[];
}

export interface MarkerState {
  anchorSha: string | null;
  batchShas: string[];
  // 서버가 계산한 범위(경계 다음 ~ 브랜치 끝) 안에서 건너뛴 커밋과 사유
  skipped: ReadonlyMap<string, SkipReason>;
  excluded: ReadonlyMap<string, ExcludedReason>;
  // 밀린 커밋 (회차에 쓴 것도 들어 있을 수 있음, 표시는 comlogUsedShas 를 뺀 것만)
  backlogShas: ReadonlySet<string>;
  // 회차 작업(실패 제외)에 쓴 커밋 (일반 글 화면은 밀린 커밋 중 쓴 것만, 회차 화면은 전체)
  comlogUsedShas: ReadonlySet<string>;
  // 보고 있는 초안의 최근 완료 작업 commit_shas
  appliedShas: ReadonlySet<string>;
  // 화면 종류: 회차 화면(소개·새 회차·회차)이면 "사용됨" 을 회차 작업 기준으로 봄
  viewKind: DraftKind;
}

/**
 * 자동 대상에 들어갈 수 있는 커밋인지 (머지 커밋만 아님)
 * - 계산한 범위 안이면 서버 사유를, 범위 밖(경계 이전, 20개 이후 등)은 부모 수를 봄
 * - PR 로 들어온 커밋, GitHub 가 만든 squash·rebase 커밋도 수집 대상
 */
export const isCollectable = (
  commit: MarkerCommit,
  { skipped }: Pick<MarkerState, 'skipped'>,
) => skipped.get(commit.sha) !== 'merge' && !isMergeCommit(commit);

// 이전 자동 초안에 이미 쓴 커밋인지 (서버가 계산한 범위 안에서만 알 수 있음)
const isConsumed = (
  commit: MarkerCommit,
  { skipped }: Pick<MarkerState, 'skipped'>,
) => skipped.get(commit.sha) === 'consumed';

// 밀린 커밋이면서 아직 회차에 쓰이지 않았는지
const isOpenBacklog = (
  commit: MarkerCommit,
  {
    backlogShas,
    comlogUsedShas,
  }: Pick<MarkerState, 'backlogShas' | 'comlogUsedShas'>,
) => backlogShas.has(commit.sha) && !comlogUsedShas.has(commit.sha);

/**
 * 커밋 줄 표시: 자동 대상 표시에 "이 초안에 반영됨" 을 더함 (머지 커밋 제외)
 */
export const getCommitMarkers = (
  commit: MarkerCommit,
  state: MarkerState,
): CommitMarker[] => {
  const markers = getBaseMarkers(commit, state);

  if (isCollectable(commit, state) && state.appliedShas.has(commit.sha)) {
    markers.push({ kind: 'applied' });
  }

  return markers;
};

// 표시 우선순위(수집 안 됨 → 제외 → 밀림 → 이미 사용됨)는 서버의 getSkipReason 과 같음
const getBaseMarkers = (
  commit: MarkerCommit,
  state: MarkerState,
): CommitMarker[] => {
  if (!isCollectable(commit, state)) return [{ kind: 'not_collected' }];

  const reason = state.excluded.get(commit.sha);

  if (reason && reason !== 'backlog') return [{ kind: 'excluded', reason }];

  if (isOpenBacklog(commit, state)) return [{ kind: 'backlog' }];

  // 회차 화면은 회차 작업에 쓴 커밋을, 일반 글 화면은 지금처럼 자동 초안에 쓴 커밋을 사용됨으로 봄
  if (state.viewKind === 'comlog') {
    if (state.comlogUsedShas.has(commit.sha)) return [{ kind: 'comlog_used' }];
  } else if (isConsumed(commit, state)) {
    return [{ kind: 'consumed' }];
  }

  const index = state.batchShas.indexOf(commit.sha);

  if (index < 0) return [];

  const markers: CommitMarker[] = [];

  if (commit.sha === state.anchorSha) markers.push({ kind: 'anchor' });

  markers.push({ kind: 'auto', position: index + 1 });

  return markers;
};

/**
 * 자동 초안이 꺼져 있을 때의 커밋 줄 표시 (기준점·묶음·제외는 없음, 머지 커밋 제외)
 * - 회차는 스튜디오에서 직접 쓰므로 회차 화면의 "회차에 사용됨" 과 보고 있는 초안의 "적용됨" 은 보여 줌
 */
export const getOffMarkers = (
  commit: MarkerCommit,
  state: Pick<MarkerState, 'appliedShas' | 'comlogUsedShas' | 'viewKind'>,
): CommitMarker[] => {
  if (isMergeCommit(commit)) return [];

  const markers: CommitMarker[] = [];

  if (state.viewKind === 'comlog' && state.comlogUsedShas.has(commit.sha)) {
    markers.push({ kind: 'comlog_used' });
  }

  if (state.appliedShas.has(commit.sha)) markers.push({ kind: 'applied' });

  return markers;
};

/**
 * 커밋 줄 메뉴 구성 ("여기를 기준점으로" 는 메뉴가 있으면 항상 있음)
 * - 머지 커밋: 메뉴 없음 (null)
 * - exclude: 제외 / 제외 취소 / 없음 (이미 사용된 커밋은 다시 쓰이지 않아 제외할 필요가 없음)
 */
export const getCommitMenu = (
  commit: MarkerCommit,
  state: MarkerState,
): { exclude: 'exclude' | 'restore' | null } | null => {
  if (!isCollectable(commit, state)) return null;

  if (state.excluded.has(commit.sha)) return { exclude: 'restore' };

  return { exclude: isConsumed(commit, state) ? null : 'exclude' };
};
