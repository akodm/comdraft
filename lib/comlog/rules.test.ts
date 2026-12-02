import { describe, expect, it } from 'vitest';
import {
  COMLOG_MAX_TECH,
  canViewEntry,
  canViewProject,
  effectiveVisibility,
  isIndexable,
  isIndexableProject,
  isListedEntry,
  mergeTechStack,
  parseDemoUrl,
  removeTech,
  shouldRecommendPreset,
  showGithubLink,
  topLanguages,
  type ComlogAccess,
  type ComlogVisibility,
} from '@/lib/comlog/rules';

const access = (over: Partial<ComlogAccess> = {}): ComlogAccess => ({
  enabled: true,
  bannedAt: null,
  ownerId: 'owner',
  projectVisibility: 'public',
  ...over,
});
const entry = (
  visibility: ComlogVisibility = 'public',
  bannedAt: Date | null = null,
) => ({ visibility, bannedAt });

describe('effectiveVisibility', () => {
  const table: Array<[ComlogVisibility, ComlogVisibility, ComlogVisibility]> = [
    ['public', 'public', 'public'],
    ['public', 'unlisted', 'unlisted'],
    ['public', 'private', 'private'],
    ['unlisted', 'public', 'unlisted'],
    ['unlisted', 'unlisted', 'unlisted'],
    ['unlisted', 'private', 'private'],
    ['private', 'public', 'private'],
    ['private', 'unlisted', 'private'],
    ['private', 'private', 'private'],
  ];

  it.each(table)('%s + %s -> %s', (p, e, expected) => {
    expect(effectiveVisibility(p, e)).toBe(expected);
  });
});

describe('canViewProject', () => {
  it('public 은 누구나', () => {
    expect(canViewProject(access(), null)).toBe(true);
  });

  it('private 은 작성자만', () => {
    const a = access({ projectVisibility: 'private' });
    expect(canViewProject(a, 'owner')).toBe(true);
    expect(canViewProject(a, 'other')).toBe(false);
    expect(canViewProject(a, null)).toBe(false);
  });

  it('꺼짐·밴이면 작성자도 false', () => {
    expect(canViewProject(access({ enabled: false }), 'owner')).toBe(false);
    expect(canViewProject(access({ bannedAt: new Date() }), 'owner')).toBe(
      false,
    );
  });
});

describe('canViewEntry', () => {
  it('private 회차는 작성자만', () => {
    const e = entry('private');
    expect(canViewEntry(access(), e, 'owner')).toBe(true);
    expect(canViewEntry(access(), e, 'other')).toBe(false);
    expect(canViewEntry(access(), e, null)).toBe(false);
  });

  it('unlisted 는 누구나 (링크)', () => {
    expect(canViewEntry(access(), entry('unlisted'), null)).toBe(true);
  });

  it('꺼짐이면 작성자도 false', () => {
    expect(canViewEntry(access({ enabled: false }), entry(), 'owner')).toBe(
      false,
    );
  });

  it('프로젝트 밴이면 false', () => {
    expect(
      canViewEntry(access({ bannedAt: new Date() }), entry(), 'owner'),
    ).toBe(false);
  });

  it('회차 밴이면 false', () => {
    expect(canViewEntry(access(), entry('public', new Date()), 'owner')).toBe(
      false,
    );
  });

  it('프로젝트 private 이면 남은 못 봄', () => {
    const a = access({ projectVisibility: 'private' });
    expect(canViewEntry(a, entry(), 'other')).toBe(false);
    expect(canViewEntry(a, entry(), 'owner')).toBe(true);
  });
});

describe('isListedEntry / isIndexable', () => {
  it('프로젝트 unlisted + 회차 public → 목록 아님', () => {
    const a = access({ projectVisibility: 'unlisted' });
    expect(isListedEntry(a, entry())).toBe(false);
    expect(isIndexable(a, entry())).toBe(false);
  });

  it('실효 public 이면 true', () => {
    expect(isListedEntry(access(), entry())).toBe(true);
    expect(isIndexable(access(), entry())).toBe(true);
  });

  it('꺼짐·밴·회차 밴이면 false', () => {
    expect(isListedEntry(access({ enabled: false }), entry())).toBe(false);
    expect(isListedEntry(access({ bannedAt: new Date() }), entry())).toBe(
      false,
    );
    expect(isListedEntry(access(), entry('public', new Date()))).toBe(false);
  });
});

describe('isIndexableProject', () => {
  it('공개 프로젝트에 목록에 오를 회차가 하나 이상 있으면 색인', () => {
    expect(isIndexableProject(access(), 1)).toBe(true);
    expect(isIndexableProject(access(), 3)).toBe(true);
  });

  it('목록에 오를 회차가 없으면 공개 프로젝트여도 색인하지 않음 (켜자마자 저장소 정보가 노출되지 않게)', () => {
    expect(isIndexableProject(access(), 0)).toBe(false);
  });

  it('일부 공개·꺼짐·밴 프로젝트는 회차가 있어도 색인하지 않음', () => {
    expect(
      isIndexableProject(access({ projectVisibility: 'unlisted' }), 2),
    ).toBe(false);
    expect(isIndexableProject(access({ enabled: false }), 2)).toBe(false);
    expect(isIndexableProject(access({ bannedAt: new Date() }), 2)).toBe(false);
  });
});

describe('mergeTechStack', () => {
  it('removed·중복 제외, 기존 순서 뒤에 추가', () => {
    expect(
      mergeTechStack(['next.js'], ['zod'], ['ZOD', 'drizzle', 'next.js']),
    ).toEqual(['next.js', 'drizzle']);
  });

  it('최대 20개', () => {
    const added = Array.from({ length: 21 }, (_, i) => `t${i}`);
    expect(mergeTechStack([], [], added)).toHaveLength(COMLOG_MAX_TECH);
  });
});

describe('removeTech', () => {
  it('스택에서 빼고 removed 에 정규화해 추가', () => {
    expect(removeTech(['next.js', 'zod'], ['x'], ' ZOD ')).toEqual({
      stack: ['next.js'],
      removed: ['x', 'zod'],
    });
  });

  it('removed 중복 없음', () => {
    expect(removeTech(['a'], ['a'], 'a').removed).toEqual(['a']);
  });
});

describe('topLanguages', () => {
  it('바이트 내림차순, 정규화, 개수 제한', () => {
    expect(
      topLanguages({ TypeScript: 100, CSS: 10, 'Vim Script': 50, Go: 5 }),
    ).toEqual(['typescript', 'vim-script', 'css']);
    expect(topLanguages({ A: 1, B: 2 }, 1)).toEqual(['b']);
  });
});

describe('showGithubLink', () => {
  it('비공개 저장소면 항상 false', () => {
    expect(showGithubLink({ showGithubLink: true }, { isPrivate: true })).toBe(
      false,
    );
    expect(showGithubLink({ showGithubLink: true }, { isPrivate: false })).toBe(
      true,
    );
    expect(
      showGithubLink({ showGithubLink: false }, { isPrivate: false }),
    ).toBe(false);
  });
});

describe('parseDemoUrl', () => {
  it('http/https 만', () => {
    expect(parseDemoUrl('javascript:alert(1)')).toBeNull();
    expect(parseDemoUrl('ftp://a.com')).toBeNull();
    expect(parseDemoUrl(' https://a.com/x ')).toBe('https://a.com/x');
    expect(parseDemoUrl('http://a.com')).toBe('http://a.com');
  });

  it('잘못된 값·길이 초과', () => {
    expect(parseDemoUrl(123)).toBeNull();
    expect(parseDemoUrl('not a url')).toBeNull();
    expect(parseDemoUrl(`https://a.com/${'a'.repeat(2048)}`)).toBeNull();
  });
});

describe('shouldRecommendPreset', () => {
  it('프리셋이 비었거나 100자 미만이면 권장', () => {
    expect(shouldRecommendPreset('')).toBe(true);
    expect(shouldRecommendPreset('   ')).toBe(true);
    expect(shouldRecommendPreset('a'.repeat(99))).toBe(true);
  });

  it('100자 이상이면 권장하지 않음', () => {
    expect(shouldRecommendPreset('a'.repeat(100))).toBe(false);
  });
});
