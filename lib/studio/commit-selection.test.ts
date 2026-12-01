import { describe, expect, it } from 'vitest';
import { hasSelectionChanged } from '@/lib/studio/comlog-view';
import {
  EMPTY_SELECTION,
  enterEntrySelection,
  leaveEntrySelection,
  listSelectedCommits,
  summarizeAppliedCommits,
  type CommitSelection,
} from '@/lib/studio/commit-selection';

const selection = (
  shas: string[],
  preselectedDraftId: string | null = null,
): CommitSelection => ({ shas: new Set(shas), preselectedDraftId });

describe('enterEntrySelection (회차를 열 때)', () => {
  it('반영한 커밋이 있으면 그 커밋으로 바꾸고 회차를 기억', () => {
    const next = enterEntrySelection(selection(['x']), 'entry-a', ['a', 'b']);

    expect([...next.shas]).toEqual(['a', 'b']);
    expect(next.preselectedDraftId).toBe('entry-a');
  });

  it('반영한 커밋이 없으면(작성 전·작성 중) 고른 커밋을 그대로 둠', () => {
    const current = selection(['x']);

    expect(enterEntrySelection(current, 'entry-a', [])).toBe(current);
  });

  it('같은 회차를 다시 작성해 반영 커밋이 바뀌면 새 커밋으로', () => {
    const next = enterEntrySelection(
      selection(['a', 'c'], 'entry-a'),
      'entry-a',
      ['c'],
    );

    expect([...next.shas]).toEqual(['c']);
  });
});

describe('leaveEntrySelection (회차에서 다른 화면으로)', () => {
  it('미리 고른 회차를 떠나면 고른 커밋을 비움 (새 회차·다른 회차·소개·일반 초안)', () => {
    const current = selection(['a', 'b'], 'entry-a');

    for (const next of ['entry-b', 'post-1', undefined]) {
      expect(leaveEntrySelection(current, next)).toEqual(EMPTY_SELECTION);
    }
  });

  it('미리 고른 회차에 머무르면 (직접 바꾼 선택 포함) 그대로', () => {
    const current = selection(['a'], 'entry-a');

    expect(leaveEntrySelection(current, 'entry-a')).toBe(current);
  });

  it('회차 미리 고르기가 없던 선택은 화면을 옮겨도 그대로 (새 초안 → 만든 초안)', () => {
    const current = selection(['x']);

    expect(leaveEntrySelection(current, 'post-1')).toBe(current);
    expect(leaveEntrySelection(current, undefined)).toBe(current);
  });
});

describe('listSelectedCommits (보낼 커밋 = 화면에 보일 커밋)', () => {
  const commits = [
    { sha: 'n1', subject: 'feat: 1' },
    { sha: 'n2', subject: 'fix: 2' },
    { sha: 'n3', subject: 'chore: 3' },
  ];

  it('불러온 커밋은 목록 순서(최신순)로, 아직 불러오지 않은 커밋은 뒤에 고른 순서로', () => {
    expect(listSelectedCommits(commits, new Set(['old1', 'n3', 'n1']))).toEqual(
      [
        { sha: 'n1', subject: 'feat: 1' },
        { sha: 'n3', subject: 'chore: 3' },
        { sha: 'old1', subject: null },
      ],
    );
  });

  it('불러오지 않은 반영 커밋도 보내므로, 보낼 커밋과 "다시 작성" 비교가 같은 집합을 봄', () => {
    const applied = ['n2', 'old1'];
    const shas = new Set(applied);
    const sent = listSelectedCommits(commits, shas).map(({ sha }) => sha);

    expect(new Set(sent)).toEqual(new Set(applied));
    expect(hasSelectionChanged(shas, applied)).toBe(false);
  });

  it('고른 커밋이 없으면 빈 목록', () => {
    expect(listSelectedCommits(commits, new Set())).toEqual([]);
  });
});

describe('summarizeAppliedCommits (회차 위 커밋 요약)', () => {
  const commits = [
    { sha: 'a', committedAt: '2026-11-05T03:00:00Z' },
    { sha: 'b', committedAt: '2026-11-02T10:00:00Z' },
    { sha: 'c', committedAt: null },
  ];

  it('개수는 반영한 커밋 전체, 날짜는 불러온 커밋 중 가장 이른·늦은 날짜', () => {
    expect(summarizeAppliedCommits(['a', 'b', 'c', 'old'], commits)).toEqual({
      count: 4,
      from: '2026-11-02T10:00:00Z',
      to: '2026-11-05T03:00:00Z',
    });
  });

  it('날짜를 아는 커밋이 없으면 개수만', () => {
    expect(summarizeAppliedCommits(['c', 'old'], commits)).toEqual({
      count: 2,
      from: null,
      to: null,
    });
  });
});
