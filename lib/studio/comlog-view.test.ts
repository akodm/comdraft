import { describe, expect, it } from 'vitest';
import {
  getStudioComlogPath,
  hasSelectionChanged,
  isComlogView,
  splitStudioDrafts,
} from '@/lib/studio/comlog-view';
import type { StudioDraftSummary } from '@/lib/studio/queries';

const summary = (
  id: string,
  kind: StudioDraftSummary['kind'],
  createdAt: string,
): StudioDraftSummary => ({
  id,
  title: id,
  status: 'draft',
  kind,
  pairedDraftId: null,
  visibility: null,
  isAwaitingInput: false,
  createdAt: new Date(createdAt),
});

describe('splitStudioDrafts', () => {
  it('종류로 나누고 회차는 만든 순서의 최신순, 일반 초안은 받은 순서 그대로', () => {
    const drafts = [
      summary('post-a', 'post', '2026-11-01T00:00:00Z'),
      summary('entry-old', 'comlog', '2026-11-02T00:00:00Z'),
      summary('post-b', 'post', '2026-11-05T00:00:00Z'),
      summary('entry-new', 'comlog', '2026-11-10T00:00:00Z'),
      summary('entry-mid', 'comlog', '2026-11-03T00:00:00Z'),
    ];

    const { entries, regular } = splitStudioDrafts(drafts);

    expect(entries.map(({ id }) => id)).toEqual([
      'entry-new',
      'entry-mid',
      'entry-old',
    ]);
    expect(regular.map(({ id }) => id)).toEqual(['post-a', 'post-b']);
  });

  it('만든 시각이 같으면 id 로 순서를 고정하고 입력 배열은 바꾸지 않음', () => {
    const drafts = [
      summary('b', 'comlog', '2026-11-02T00:00:00Z'),
      summary('c', 'comlog', '2026-11-02T00:00:00Z'),
    ];

    expect(splitStudioDrafts(drafts).entries.map(({ id }) => id)).toEqual([
      'c',
      'b',
    ]);
    expect(drafts.map(({ id }) => id)).toEqual(['b', 'c']);
  });
});

describe('isComlogView', () => {
  const base = '/dashboard/repositories/repo-1';

  it('프로젝트 소개 경로면 초안이 없어도 회차 칸을 보임', () => {
    expect(isComlogView(`${base}/comlog`, null)).toBe(true);
    expect(isComlogView(`/en${base}/comlog`, null)).toBe(true);
  });

  it('새 회차 경로도 회차 칸을 보임', () => {
    expect(isComlogView(`${base}/comlog/new`, null)).toBe(true);
  });

  it('회차 초안을 보고 있으면 회차 칸을 보임', () => {
    expect(isComlogView(`${base}/drafts/d-1`, { kind: 'comlog' })).toBe(true);
  });

  it('일반 초안이나 새 초안 화면이면 지금의 세 칸', () => {
    expect(isComlogView(`${base}/drafts/d-1`, { kind: 'post' })).toBe(false);
    expect(isComlogView(`${base}/drafts`, null)).toBe(false);
  });

  it('저장소 이름이 comlog 여도 경로 조각 위치로만 판단', () => {
    expect(isComlogView('/dashboard/repositories/comlog/drafts', null)).toBe(
      false,
    );
  });
});

describe('hasSelectionChanged', () => {
  it('반영한 커밋이 없으면 처음 작성이라 바뀐 것으로 보지 않음', () => {
    expect(hasSelectionChanged(new Set(['a']), [])).toBe(false);
  });

  it('반영한 커밋과 같으면 순서와 무관하게 그대로', () => {
    expect(hasSelectionChanged(new Set(['b', 'a']), ['a', 'b'])).toBe(false);
  });

  it('하나라도 빼거나 더하면 바뀜', () => {
    expect(hasSelectionChanged(new Set(['a']), ['a', 'b'])).toBe(true);
    expect(hasSelectionChanged(new Set(['a', 'b', 'c']), ['a', 'b'])).toBe(
      true,
    );
    expect(hasSelectionChanged(new Set(['a', 'c']), ['a', 'b'])).toBe(true);
  });
});

describe('getStudioComlogPath', () => {
  it('저장소별 프로젝트 소개 경로 (로케일 없음)', () => {
    expect(getStudioComlogPath('repo-1')).toBe(
      '/dashboard/repositories/repo-1/comlog',
    );
  });
});
