import { describe, expect, it } from 'vitest';
import {
  getComlogEntryPath,
  getComlogProjectPath,
  getOwnerComlogPath,
  getEncodedComlogEntryPath,
  getEncodedComlogProjectPath,
  parseComlogEntryParam,
  parseComlogEntrySegment,
  parseComlogProjectParam,
  parseComlogProjectPath,
} from '@/lib/comlog/paths';

const PROJECT_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const POST_ID = 'a1B2c3D4e5';

describe('getComlogProjectPath', () => {
  it('slug 가 있으면 slug-id, 없으면 id 만', () => {
    expect(getComlogProjectPath({ id: PROJECT_ID, slug: 'comdraft' })).toBe(
      `/comlog/comdraft-${PROJECT_ID}`,
    );
    expect(getComlogProjectPath({ id: PROJECT_ID, slug: '' })).toBe(
      `/comlog/${PROJECT_ID}`,
    );
  });

  it('인코딩 주소는 slug 를 퍼센트 인코딩', () => {
    expect(getEncodedComlogProjectPath({ id: PROJECT_ID, slug: '한글' })).toBe(
      `/comlog/${encodeURIComponent(`한글-${PROJECT_ID}`)}`,
    );
  });
});

describe('getComlogEntryPath', () => {
  it('프로젝트 주소 뒤에 게시글 id-slug 조각을 붙인다', () => {
    expect(
      getComlogEntryPath(
        { id: PROJECT_ID, slug: 'comdraft' },
        { id: POST_ID, slug: 'first-log' },
      ),
    ).toBe(`/comlog/comdraft-${PROJECT_ID}/first-log-${POST_ID}`);
    expect(
      getComlogEntryPath(
        { id: PROJECT_ID, slug: '' },
        { id: POST_ID, slug: '' },
      ),
    ).toBe(`/comlog/${PROJECT_ID}/${POST_ID}`);
  });

  it('인코딩 주소는 두 조각을 각각 퍼센트 인코딩', () => {
    expect(
      getEncodedComlogEntryPath(
        { id: PROJECT_ID, slug: '프로젝트' },
        { id: POST_ID, slug: '회차' },
      ),
    ).toBe(
      `/comlog/${encodeURIComponent(`프로젝트-${PROJECT_ID}`)}/${encodeURIComponent(`회차-${POST_ID}`)}`,
    );
  });
});

describe('parseComlogProjectPath', () => {
  it('만든 주소 조각을 되돌린다 (slug 안의 - 와 UUID 의 - 를 구분)', () => {
    for (const project of [
      { id: PROJECT_ID, slug: 'my-cool-app' },
      { id: PROJECT_ID, slug: '한글-프로젝트' },
      { id: PROJECT_ID, slug: '' },
    ]) {
      const segment = getComlogProjectPath(project).slice('/comlog/'.length);

      expect(parseComlogProjectPath(segment)).toEqual(project);
    }
  });

  it('UUID 로 끝나지 않거나 구분자가 없으면 null', () => {
    expect(parseComlogProjectPath('')).toBeNull();
    expect(parseComlogProjectPath('comdraft')).toBeNull();
    expect(parseComlogProjectPath(`comdraft${PROJECT_ID}`)).toBeNull();
    expect(parseComlogProjectPath(`comdraft-${PROJECT_ID}x`)).toBeNull();
    expect(
      parseComlogProjectPath(`comdraft-${PROJECT_ID.toUpperCase()}`),
    ).toBeNull();
    expect(parseComlogProjectPath(`-${PROJECT_ID}`)).toBeNull();
  });
});

describe('parseComlogEntrySegment', () => {
  it('게시글 주소 조각 규칙을 그대로 따른다', () => {
    expect(parseComlogEntrySegment(`first-log-${POST_ID}`)).toEqual({
      id: POST_ID,
      slug: 'first-log',
    });
    expect(parseComlogEntrySegment(POST_ID)).toEqual({ id: POST_ID, slug: '' });
    expect(parseComlogEntrySegment('first-log-short')).toBeNull();
  });
});

describe('parseComlogProjectParam / parseComlogEntryParam', () => {
  it('인코딩된 라우트 조각을 디코드해 파싱', () => {
    expect(
      parseComlogProjectParam(encodeURIComponent(`한글-${PROJECT_ID}`)),
    ).toEqual({ id: PROJECT_ID, slug: '한글' });
    expect(
      parseComlogEntryParam(encodeURIComponent(`회차-${POST_ID}`)),
    ).toEqual({ id: POST_ID, slug: '회차' });
  });

  it('잘못된 퍼센트 인코딩이면 null', () => {
    expect(parseComlogProjectParam(`%E0%A4%A-${PROJECT_ID}`)).toBeNull();
    expect(parseComlogEntryParam(`%E0%A4%A-${POST_ID}`)).toBeNull();
  });
});

describe('getOwnerComlogPath', () => {
  const project = {
    id: '11111111-2222-3333-4444-555555555555',
    slug: 'my-app',
  };

  it('켜져 있고 숨겨지지 않았으면 공개 범위와 상관없이 프로젝트 주소', () => {
    expect(
      getOwnerComlogPath({ ...project, enabled: true, bannedAt: null }),
    ).toBe(getComlogProjectPath(project));
  });

  it('comlog 를 켠 적이 없거나 꺼져 있거나 숨겨졌으면 null (작성자에게도 404 라서)', () => {
    expect(getOwnerComlogPath(null)).toBeNull();
    expect(
      getOwnerComlogPath({ ...project, enabled: false, bannedAt: null }),
    ).toBeNull();
    expect(
      getOwnerComlogPath({ ...project, enabled: true, bannedAt: new Date() }),
    ).toBeNull();
  });
});
