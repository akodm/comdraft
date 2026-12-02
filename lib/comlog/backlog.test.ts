import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({ db: {} }));
vi.mock('@/lib/auto-draft/store', () => ({ recordBacklog: vi.fn() }));

import {
  buildFailedBacklogFilter,
  countOpenBacklog,
  matchesFailedBacklogFilter,
  type BacklogCandidateJob,
} from '@/lib/comlog/backlog';

const failedClaimed: BacklogCandidateJob = {
  draftKind: 'comlog',
  source: 'commit_trigger',
  status: 'failed',
  boundaryClaimed: true,
  backlogRecordedAt: null,
};

describe('countOpenBacklog', () => {
  it('회차에 쓰인 커밋은 세지 않는다', () => {
    expect(countOpenBacklog(['a', 'b', 'c'], new Set(['b']))).toBe(2);
  });

  it('밀린 커밋이 없으면 0', () => {
    expect(countOpenBacklog([], new Set(['b']))).toBe(0);
  });
});

describe('matchesFailedBacklogFilter', () => {
  const filter = buildFailedBacklogFilter();

  it('경계가 지나간 실패한 회차 트리거 작업은 대상', () => {
    expect(matchesFailedBacklogFilter(failedClaimed, filter)).toBe(true);
  });

  it('boundary_claimed 가 아닌 작업은 제외', () => {
    expect(
      matchesFailedBacklogFilter(
        { ...failedClaimed, boundaryClaimed: false },
        filter,
      ),
    ).toBe(false);
  });

  it('일반 글(post) 작업은 제외', () => {
    expect(
      matchesFailedBacklogFilter(
        { ...failedClaimed, draftKind: 'post' },
        filter,
      ),
    ).toBe(false);
  });

  it('이미 기록한 작업, 실패가 아닌 작업, 직접 요청 작업은 제외', () => {
    expect(
      matchesFailedBacklogFilter(
        { ...failedClaimed, backlogRecordedAt: new Date() },
        filter,
      ),
    ).toBe(false);
    expect(
      matchesFailedBacklogFilter(
        { ...failedClaimed, status: 'running' },
        filter,
      ),
    ).toBe(false);
    expect(
      matchesFailedBacklogFilter(
        { ...failedClaimed, source: 'studio' },
        filter,
      ),
    ).toBe(false);
  });
});
