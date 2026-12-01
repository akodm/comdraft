import { describe, expect, it } from 'vitest';
import type { ComlogAccess } from '@/lib/comlog/rules';
import {
  isLinkablePairedPost,
  pickAdjacentEntries,
  summarizeListedProjects,
  toEntryListItems,
  type ComlogEntryRow,
} from '@/lib/comlog/entries';

const OWNER = 'owner';

const access = (overrides: Partial<ComlogAccess> = {}): ComlogAccess => ({
  enabled: true,
  bannedAt: null,
  ownerId: OWNER,
  projectVisibility: 'public',
  ...overrides,
});

const row = (
  id: string,
  day: number,
  overrides: Partial<ComlogEntryRow> = {},
): ComlogEntryRow => ({
  id,
  slug: `slug-${id}`,
  title: `title-${id}`,
  excerpt: '',
  visibility: 'public',
  bannedAt: null,
  publishedAt: new Date(Date.UTC(2026, 10, day)),
  thumbnailUrl: null,
  ...overrides,
});

// 최신순으로 들어오는 회차: e4 (비공개), e3 (밴), e2 (일부 공개), e1 (공개)
const rows = [
  row('e4', 4, { visibility: 'private' }),
  row('e3', 3, { bannedAt: new Date() }),
  row('e2', 2, { visibility: 'unlisted' }),
  row('e1', 1),
];

describe('toEntryListItems', () => {
  it('남에게는 비공개·밴·일부 공개 회차를 빼고 최신순을 유지한다', () => {
    const items = toEntryListItems(rows, access(), 'someone');

    expect(items.map((item) => item.id)).toEqual(['e1']);
    expect(items.every((item) => !item.isPrivate)).toBe(true);
  });

  it('일부 공개 프로젝트를 주소로 연 사람에게도 공개 회차는 목록에 나온다', () => {
    const items = toEntryListItems(
      rows,
      access({ projectVisibility: 'unlisted' }),
      null,
    );

    expect(items.map((item) => item.id)).toEqual(['e1']);
  });

  it('지금 연 일부 공개 회차는 keepId 로 남겨 이전/다음 기준으로 쓴다', () => {
    const items = toEntryListItems(rows, access(), null, 'e2');

    expect(items.map((item) => item.id)).toEqual(['e2', 'e1']);
    // 볼 수 없는 회차는 keepId 여도 남기지 않음
    expect(
      toEntryListItems(rows, access(), null, 'e4').map((item) => item.id),
    ).toEqual(['e1']);
  });

  it('작성자에게는 비공개·일부 공개 회차가 표시와 함께 남는다 (밴은 작성자에게도 숨김)', () => {
    const items = toEntryListItems(rows, access(), OWNER);

    expect(
      items.map((item) => [item.id, item.isPrivate, item.isUnlisted]),
    ).toEqual([
      ['e4', true, false],
      ['e2', false, true],
      ['e1', false, false],
    ]);
  });

  it('프로젝트가 비공개면 작성자에게는 모든 회차가 비공개 표시', () => {
    const items = toEntryListItems(
      rows,
      access({ projectVisibility: 'private' }),
      OWNER,
    );

    expect(items.every((item) => item.isPrivate)).toBe(true);
    expect(
      toEntryListItems(rows, access({ projectVisibility: 'private' }), null),
    ).toEqual([]);
  });

  it('꺼짐·밴된 프로젝트는 작성자에게도 빈 목록', () => {
    expect(toEntryListItems(rows, access({ enabled: false }), OWNER)).toEqual(
      [],
    );
    expect(
      toEntryListItems(rows, access({ bannedAt: new Date() }), OWNER),
    ).toEqual([]);
  });

  it('행의 공개 범위·밴 칸은 화면 항목에 남기지 않는다', () => {
    const [item] = toEntryListItems([row('e1', 1)], access(), null);

    expect(item).toEqual({
      id: 'e1',
      slug: 'slug-e1',
      title: 'title-e1',
      excerpt: '',
      publishedAt: new Date(Date.UTC(2026, 10, 1)),
      thumbnailUrl: null,
      isPrivate: false,
      isUnlisted: false,
    });
  });
});

describe('pickAdjacentEntries', () => {
  it('이전(더 오래된)·다음(더 최근) 회차는 목록에 오르는 회차 사이에서 고른다 (비공개·밴·일부 공개는 건너뜀)', () => {
    const items = toEntryListItems(
      [row('e5', 5), ...rows, row('e0', 0)],
      access(),
      'someone',
    );

    // 남에게는 e4(비공개)·e3(밴)·e2(일부 공개)가 없으므로 e1 의 다음은 e5
    expect(pickAdjacentEntries(items, 'e1')).toEqual({
      previous: expect.objectContaining({ id: 'e0' }),
      next: expect.objectContaining({ id: 'e5' }),
    });
  });

  it('일부 공개 회차를 직접 열면 그 회차 기준으로 앞뒤 공개 회차를 고른다', () => {
    const items = toEntryListItems(
      [row('e5', 5), ...rows, row('e0', 0)],
      access(),
      null,
      'e2',
    );

    expect(pickAdjacentEntries(items, 'e2')).toEqual({
      previous: expect.objectContaining({ id: 'e1' }),
      next: expect.objectContaining({ id: 'e5' }),
    });
    // 공개 회차의 이전/다음에는 일부 공개 회차가 끼지 않음
    expect(
      pickAdjacentEntries(toEntryListItems(rows, access(), null, 'e1'), 'e1'),
    ).toEqual({ previous: null, next: null });
  });

  it('작성자에게는 비공개·일부 공개 회차도 이전/다음에 들어간다', () => {
    const items = toEntryListItems(rows, access(), OWNER);

    expect(pickAdjacentEntries(items, 'e2').next?.id).toBe('e4');
    expect(pickAdjacentEntries(items, 'e1').next?.id).toBe('e2');
  });

  it('목록에 없는 회차면 둘 다 null', () => {
    const items = toEntryListItems(rows, access(), null);

    expect(pickAdjacentEntries(items, 'e3')).toEqual({
      previous: null,
      next: null,
    });
  });
});

describe('summarizeListedProjects', () => {
  const at = (day: number) => new Date(Date.UTC(2026, 10, day));

  it('목록에 오를 회차만 세고, 최근 회차 게시순으로 정렬한다', () => {
    const summaries = summarizeListedProjects([
      { projectId: 'a', access: access(), entry: row('a1', 1) },
      { projectId: 'a', access: access(), entry: row('a2', 5) },
      // 일부 공개 회차는 목록 기준이 아님 (최근이어도 정렬에 쓰지 않음)
      {
        projectId: 'a',
        access: access(),
        entry: row('a3', 9, { visibility: 'unlisted' }),
      },
      { projectId: 'b', access: access(), entry: row('b1', 7) },
      // 공개 회차가 없는 프로젝트는 빠짐
      {
        projectId: 'c',
        access: access(),
        entry: row('c1', 8, { visibility: 'private' }),
      },
      // 프로젝트가 공개가 아니면 빠짐
      {
        projectId: 'd',
        access: access({ projectVisibility: 'unlisted' }),
        entry: row('d1', 8),
      },
    ]);

    expect(summaries).toEqual([
      { projectId: 'b', entryCount: 1, latestPublishedAt: at(7) },
      { projectId: 'a', entryCount: 2, latestPublishedAt: at(5) },
    ]);
  });
});

describe('isLinkablePairedPost', () => {
  const paired = {
    kind: 'post' as const,
    visibility: 'public' as const,
    bannedAt: null,
  };

  it('게시된 일반 글이 공개·일부 공개이고 밴이 아니면 링크', () => {
    expect(isLinkablePairedPost(paired)).toBe(true);
    expect(isLinkablePairedPost({ ...paired, visibility: 'unlisted' })).toBe(
      true,
    );
  });

  it('없거나, 비공개거나, 밴이거나, 회차면 링크하지 않음', () => {
    expect(isLinkablePairedPost(null)).toBe(false);
    expect(isLinkablePairedPost({ ...paired, visibility: 'private' })).toBe(
      false,
    );
    expect(isLinkablePairedPost({ ...paired, bannedAt: new Date() })).toBe(
      false,
    );
    expect(isLinkablePairedPost({ ...paired, kind: 'comlog' })).toBe(false);
  });
});
