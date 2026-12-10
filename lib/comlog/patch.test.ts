import { describe, expect, it } from 'vitest';
import { buildProjectUpdate, isProjectPatch } from '@/lib/comlog/patch';

const current = {
  name: 'Old',
  techStack: ['typescript', 'css'],
  removedTech: ['shell'],
};

describe('buildProjectUpdate', () => {
  it('이름은 앞뒤 공백을 지우고 slug 도 다시 만듦', () => {
    expect(buildProjectUpdate(current, { name: '  New Name ' })).toEqual({
      name: 'New Name',
      slug: 'new-name',
    });
  });

  it('이름이 비었거나 60자를 넘으면 거부', () => {
    expect(buildProjectUpdate(current, { name: '   ' })).toBeNull();
    expect(buildProjectUpdate(current, { name: 'a'.repeat(61) })).toBeNull();
    expect(
      buildProjectUpdate(current, { name: 'a'.repeat(60) }),
    ).not.toBeNull();
  });

  it('대표 이미지는 UUID 이거나 null 만 받음 (빈 값·다른 형식은 거부)', () => {
    const id = '11111111-2222-4333-8444-555555555555';

    expect(buildProjectUpdate(current, { coverImageId: id })).toEqual({
      coverImageId: id,
    });
    expect(buildProjectUpdate(current, { coverImageId: null })).toEqual({
      coverImageId: null,
    });
    expect(buildProjectUpdate(current, { coverImageId: '' })).toBeNull();
    expect(buildProjectUpdate(current, { coverImageId: 'abc' })).toBeNull();
  });

  it('소개는 2000자까지', () => {
    expect(buildProjectUpdate(current, { intro: 'a'.repeat(2001) })).toBeNull();
    expect(buildProjectUpdate(current, { intro: '' })).toEqual({ intro: '' });
  });

  it('지운 기술은 removed 로, 다시 넣은 기술은 removed 에서 뺌', () => {
    expect(
      buildProjectUpdate(current, { techStack: ['TypeScript', 'Shell'] }),
    ).toEqual({
      techStack: ['typescript', 'shell'],
      removedTech: ['css'],
    });
  });

  it('기술이 20개를 넘거나 문자열이 아니면 거부', () => {
    const many = Array.from({ length: 21 }, (_, i) => `t${i}`);

    expect(buildProjectUpdate(current, { techStack: many })).toBeNull();
    expect(
      buildProjectUpdate(current, { techStack: [1] as unknown as string[] }),
    ).toBeNull();
  });

  it('데모 링크는 http/https 만, 빈 값이면 지움', () => {
    expect(buildProjectUpdate(current, { demoUrl: 'javascript:1' })).toBeNull();
    expect(buildProjectUpdate(current, { demoUrl: ' ' })).toEqual({
      demoUrl: null,
    });
    expect(buildProjectUpdate(current, { demoUrl: 'https://a.dev' })).toEqual({
      demoUrl: 'https://a.dev',
    });
  });

  it('상태·공개 범위는 허용 값만', () => {
    expect(
      buildProjectUpdate(current, { status: 'x' as 'completed' }),
    ).toBeNull();
    expect(
      buildProjectUpdate(current, { visibility: 'secret' as 'public' }),
    ).toBeNull();
    expect(buildProjectUpdate(current, { visibility: 'unlisted' })).toEqual({
      visibility: 'unlisted',
    });
  });

  it('작성자 표시는 parseAuthorDisplay 로 확인', () => {
    expect(
      buildProjectUpdate(current, {
        authorDisplay: { mode: 'nickname', nickname: '', showProfile: true },
      }),
    ).toBeNull();
    expect(
      buildProjectUpdate(current, {
        authorDisplay: { mode: 'login', nickname: 'x', showProfile: false },
      }),
    ).toEqual({
      authorDisplay: 'login',
      authorNickname: null,
      showAuthorProfile: false,
    });
  });
});

describe('isProjectPatch', () => {
  it('객체만 수정 입력으로 받음', () => {
    expect(isProjectPatch({})).toBe(true);
    expect(isProjectPatch({ name: 'a' })).toBe(true);
  });

  it('null·배열·원시값은 거부 (서버 액션 인자를 신뢰하지 않음)', () => {
    for (const value of [null, undefined, [], 'name', 1, true]) {
      expect(isProjectPatch(value)).toBe(false);
    }
  });

  it('buildProjectUpdate 도 객체가 아니면 던지지 않고 null', () => {
    expect(buildProjectUpdate(current, null as never)).toBeNull();
    expect(buildProjectUpdate(current, undefined as never)).toBeNull();
  });
});
