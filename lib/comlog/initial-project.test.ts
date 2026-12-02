import { describe, expect, it } from 'vitest';
import {
  buildInitialProject,
  type RepoSnapshot,
} from '@/lib/comlog/initial-project';

const snapshot = (overrides: Partial<RepoSnapshot> = {}): RepoSnapshot => ({
  name: 'My-Repo',
  description: null,
  homepage: null,
  isPrivate: false,
  languages: {},
  ...overrides,
});

describe('buildInitialProject', () => {
  it('설명이 없으면 소개는 빈 문자열', () => {
    expect(buildInitialProject(snapshot()).intro).toBe('');
  });

  it('설명이 있으면 소개로 씀', () => {
    expect(
      buildInitialProject(snapshot({ description: '작은 도구' })).intro,
    ).toBe('작은 도구');
  });

  it('http/https 가 아닌 홈페이지는 데모 링크로 쓰지 않음', () => {
    expect(
      buildInitialProject(snapshot({ homepage: 'ftp://x' })).demoUrl,
    ).toBeNull();
    expect(
      buildInitialProject(snapshot({ homepage: 'https://x.dev' })).demoUrl,
    ).toBe('https://x.dev');
  });

  it('언어는 많은 순 상위 3개를 기술 스택으로', () => {
    expect(
      buildInitialProject(
        snapshot({
          languages: { TypeScript: 900, CSS: 50, Shell: 10, HTML: 5 },
        }),
      ).techStack,
    ).toEqual(['typescript', 'css', 'shell']);
  });

  it('이름과 slug 를 만듦', () => {
    const project = buildInitialProject(snapshot());

    expect(project.name).toBe('My-Repo');
    expect(project.slug).toBe('my-repo');
  });

  it('처음 켜면 비공개로 시작함 (소개를 다듬고 직접 공개하도록)', () => {
    expect(buildInitialProject(snapshot()).visibility).toBe('private');
  });
});
