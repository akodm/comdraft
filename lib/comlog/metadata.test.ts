import { describe, expect, it } from 'vitest';
import {
  buildComlogEntryMetadata,
  buildComlogProjectMetadata,
  toProjectDescription,
} from '@/lib/comlog/metadata';
import type {
  ComlogEntryPage,
  ComlogProjectPage,
  ComlogProjectView,
} from '@/lib/comlog/queries';

const ORIGIN = 'https://comdraft.dev';
const PROJECT_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const author = { name: '작성자', image: null, profileUrl: null };

const project: ComlogProjectView = {
  id: PROJECT_ID,
  slug: 'app',
  name: 'App',
  intro: '첫 줄\n\n  둘째 줄',
  status: 'in_progress',
  techStack: ['nextjs'],
  coverUrl: null,
  demoUrl: null,
  githubUrl: null,
  visibility: 'public',
  updatedAt: new Date(0),
  author,
};

const projectPage = (isIndexable: boolean): ComlogProjectPage => ({
  project,
  entries: [],
  isOwner: false,
  isIndexable,
});

const entryPage = (isIndexable: boolean): ComlogEntryPage => ({
  project,
  entry: {
    id: 'a1B2c3D4e5',
    slug: 'log',
    title: '회차',
    excerpt: '요약',
    content: { type: 'doc' },
    locale: 'en',
    tags: [],
    publishedAt: new Date(0),
    updatedAt: new Date(0),
    author,
    isPrivate: false,
  },
  previous: null,
  next: null,
  pairedPost: null,
  isIndexable,
});

describe('toProjectDescription', () => {
  it('줄바꿈·연속 공백을 하나로 모으고 160자에서 자른다', () => {
    expect(toProjectDescription('첫 줄\n\n  둘째 줄')).toBe('첫 줄 둘째 줄');
    expect(Array.from(toProjectDescription('가'.repeat(200)))).toHaveLength(
      160,
    );
  });
});

describe('buildComlogProjectMetadata', () => {
  it('공개 프로젝트는 언어별 대표 주소로 검색에 노출', () => {
    const metadata = buildComlogProjectMetadata(
      projectPage(true),
      ORIGIN,
      'ko',
      '기본 설명',
    );

    expect(metadata.alternates?.canonical).toBe(
      `${ORIGIN}/ko/comlog/app-${PROJECT_ID}`,
    );
    expect(metadata.description).toBe('첫 줄 둘째 줄');
    expect(metadata.robots).toBeUndefined();
  });

  it('검색 노출 대상이 아니면 noindex, 소개가 비면 기본 설명', () => {
    const metadata = buildComlogProjectMetadata(
      { ...projectPage(false), project: { ...project, intro: ' ' } },
      ORIGIN,
      'ko',
      '기본 설명',
    );

    expect(metadata.robots).toEqual({ index: false });
    expect(metadata.description).toBe('기본 설명');
  });
});

describe('buildComlogEntryMetadata', () => {
  it('대표 주소는 게시 언어의 회차 주소', () => {
    const metadata = buildComlogEntryMetadata(entryPage(true), ORIGIN);

    expect(metadata.alternates?.canonical).toBe(
      `${ORIGIN}/en/comlog/app-${PROJECT_ID}/log-a1B2c3D4e5`,
    );
    expect(metadata.robots).toBeUndefined();
  });

  it('일부 공개·비공개 회차는 noindex', () => {
    expect(buildComlogEntryMetadata(entryPage(false), ORIGIN).robots).toEqual({
      index: false,
    });
  });
});
