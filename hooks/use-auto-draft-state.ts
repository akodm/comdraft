import { useCallback, useEffect, useRef, useState } from 'react';
import {
  excludeAutoDraftCommit,
  loadAutoDraftState,
  restoreAutoDraftCommit,
  setAutoDraftAnchor,
  type AutoDraftCommitActionResult,
  type AutoDraftStateResult,
} from '@/lib/actions/auto-draft';
import { reportError } from '@/lib/observability/report-error';
import type { DraftKind } from '@/lib/studio/options';

export type AutoDraftCommitAction = 'anchor' | 'exclude' | 'restore';

export interface AutoDraftState {
  // 아직 불러오기 전이면 null
  state: AutoDraftStateResult | null;
  // 커밋 동작을 처리하는 중 (메뉴 항목 비활성화용)
  isPending: boolean;
  // 마지막 커밋 동작이 실패했는지
  hasActionError: boolean;
  refresh: () => Promise<void>;
  run: (action: AutoDraftCommitAction, sha: string) => Promise<void>;
}

const ACTIONS: Record<
  AutoDraftCommitAction,
  (repositoryId: string, sha: string) => Promise<AutoDraftCommitActionResult>
> = {
  anchor: setAutoDraftAnchor,
  exclude: excludeAutoDraftCommit,
  restore: restoreAutoDraftCommit,
};

/**
 * 스튜디오 커밋 목록의 자동 초안 상태 (기준점·자동 대상·제외 목록, 보고 있는 초안에 반영한 커밋)
 * - 저장소·추적 브랜치·보고 있는 초안이 바뀌면 다시 읽고, 커밋 동작 뒤에도 서버 값으로 다시 읽음
 * - 여러 요청이 겹치면 가장 나중에 보낸 응답만 반영
 */
export const useAutoDraftState = (
  repositoryId: string,
  branch: string,
  // 보고 있는 초안 (없으면 새 초안·프로젝트 소개 화면)
  draftId: string | undefined,
  // 화면 종류 (회차 화면이면 "사용됨" 을 회차 작업 기준으로 받음)
  viewKind: DraftKind,
): AutoDraftState => {
  const [state, setState] = useState<AutoDraftStateResult | null>(null);
  const [isPending, setIsPending] = useState(false);
  const [hasActionError, setHasActionError] = useState(false);
  const requestRef = useRef(0);

  const refresh = useCallback(async () => {
    const requestId = ++requestRef.current;

    try {
      const result = await loadAutoDraftState(repositoryId, draftId, viewKind);

      if (requestId === requestRef.current) setState(result);
    } catch (error) {
      reportError(error, 'studio.auto-draft.state', { repositoryId });
      if (requestId === requestRef.current) setState({ status: 'error' });
    }
  }, [repositoryId, draftId, viewKind]);

  useEffect(() => {
    // 브랜치가 바뀌면 경계도 새로 잡히므로 다시 읽음
    void refresh();
  }, [refresh, branch]);

  const run = useCallback(
    async (action: AutoDraftCommitAction, sha: string) => {
      setIsPending(true);
      setHasActionError(false);

      try {
        const result = await ACTIONS[action](repositoryId, sha);

        setHasActionError(result.status !== 'ok');
      } catch (error) {
        reportError(error, 'studio.auto-draft.commit-action', {
          repositoryId,
          action,
        });
        setHasActionError(true);
      }

      await refresh();
      setIsPending(false);
    },
    [repositoryId, refresh],
  );

  return { state, isPending, hasActionError, refresh, run };
};
