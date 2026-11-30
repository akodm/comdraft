import { describe, expect, it } from 'vitest';
import {
  AUTHOR_NICKNAME_MAX_LENGTH,
  DEFAULT_AUTHOR_DISPLAY,
  getNicknameProblem,
  normalizeAuthorNickname,
  parseAuthorDisplay,
  resolvePostAuthor,
  toAuthorDisplayDraft,
} from '@/lib/posts/author-display';

const AVATAR = 'https://avatars.githubusercontent.com/u/1?v=4';
const identity = { name: '홍길동', githubLogin: 'gildong', image: AVATAR };

describe('normalizeAuthorNickname', () => {
  it('앞뒤 공백을 지우고 안쪽 연속 공백은 하나로 줄인다', () => {
    expect(normalizeAuthorNickname('  밤의   개발자 ')).toBe('밤의 개발자');
  });

  it('비었거나 공백뿐이면 null', () => {
    expect(normalizeAuthorNickname('')).toBeNull();
    expect(normalizeAuthorNickname('   ')).toBeNull();
  });

  it('최대 길이를 넘으면 null (이모지는 한 글자로 센다)', () => {
    expect(
      normalizeAuthorNickname('가'.repeat(AUTHOR_NICKNAME_MAX_LENGTH)),
    ).toBe('가'.repeat(AUTHOR_NICKNAME_MAX_LENGTH));
    expect(
      normalizeAuthorNickname('가'.repeat(AUTHOR_NICKNAME_MAX_LENGTH + 1)),
    ).toBeNull();
    expect(
      normalizeAuthorNickname('🐢'.repeat(AUTHOR_NICKNAME_MAX_LENGTH)),
    ).toBe('🐢'.repeat(AUTHOR_NICKNAME_MAX_LENGTH));
  });

  it('제어 문자나 보이지 않는 방향 문자가 있으면 null', () => {
    expect(normalizeAuthorNickname('abc\u0000')).toBeNull();
    expect(normalizeAuthorNickname('abc\u202Edef')).toBeNull();
    expect(normalizeAuthorNickname('a\u200Bb')).toBeNull();
  });

  it('문자열이 아니면 null', () => {
    expect(normalizeAuthorNickname(42)).toBeNull();
    expect(normalizeAuthorNickname(undefined)).toBeNull();
  });
});

describe('parseAuthorDisplay', () => {
  it('GitHub 이름·아이디는 별명을 저장하지 않는다', () => {
    expect(
      parseAuthorDisplay({
        mode: 'login',
        nickname: '무시',
        showProfile: false,
      }),
    ).toEqual({ mode: 'login', nickname: null, showProfile: false });
  });

  it('별명은 정리한 별명과 함께 받는다', () => {
    expect(
      parseAuthorDisplay({
        mode: 'nickname',
        nickname: ' 밤의 개발자 ',
        showProfile: true,
      }),
    ).toEqual({ mode: 'nickname', nickname: '밤의 개발자', showProfile: true });
  });

  it('별명 방식인데 별명이 올바르지 않으면 null', () => {
    expect(
      parseAuthorDisplay({
        mode: 'nickname',
        nickname: '  ',
        showProfile: true,
      }),
    ).toBeNull();
  });

  it('허용하지 않는 방식이나 형식이면 null', () => {
    expect(
      parseAuthorDisplay({ mode: 'email', nickname: null, showProfile: true }),
    ).toBeNull();
    expect(
      parseAuthorDisplay({ mode: 'name', nickname: null, showProfile: 'yes' }),
    ).toBeNull();
    expect(parseAuthorDisplay(null)).toBeNull();
    expect(parseAuthorDisplay('name')).toBeNull();
  });
});

describe('resolvePostAuthor', () => {
  it('기본값은 GitHub 이름과 프로필 사진·링크', () => {
    expect(resolvePostAuthor(identity, DEFAULT_AUTHOR_DISPLAY)).toEqual({
      name: '홍길동',
      image: AVATAR,
      profileUrl: 'https://github.com/gildong',
    });
  });

  it('GitHub 아이디로 표시', () => {
    expect(
      resolvePostAuthor(identity, {
        mode: 'login',
        nickname: null,
        showProfile: true,
      }).name,
    ).toBe('gildong');
  });

  it('GitHub 아이디가 없으면 GitHub 이름으로 대신한다', () => {
    expect(
      resolvePostAuthor(
        { ...identity, githubLogin: null },
        { mode: 'login', nickname: null, showProfile: true },
      ),
    ).toEqual({ name: '홍길동', image: AVATAR, profileUrl: null });
  });

  it('별명으로 표시', () => {
    expect(
      resolvePostAuthor(identity, {
        mode: 'nickname',
        nickname: '밤의 개발자',
        showProfile: true,
      }).name,
    ).toBe('밤의 개발자');
  });

  it('프로필을 끄면 사진과 링크를 모두 숨긴다', () => {
    expect(
      resolvePostAuthor(identity, {
        mode: 'nickname',
        nickname: '밤의 개발자',
        showProfile: false,
      }),
    ).toEqual({ name: '밤의 개발자', image: null, profileUrl: null });
  });

  it('GitHub 아바타가 아닌 사진 주소는 쓰지 않는다', () => {
    expect(
      resolvePostAuthor(
        { ...identity, image: 'https://evil.example/a.png' },
        DEFAULT_AUTHOR_DISPLAY,
      ).image,
    ).toBeNull();
  });
});

describe('게시 창 입력값', () => {
  it('저장된 설정의 빈 별명은 빈 칸으로 연다', () => {
    expect(toAuthorDisplayDraft(DEFAULT_AUTHOR_DISPLAY)).toEqual({
      mode: 'name',
      nickname: '',
      showProfile: true,
    });
  });

  it('별명 방식일 때만 별명 문제를 알린다', () => {
    const base = { nickname: '', showProfile: true };

    expect(getNicknameProblem({ ...base, mode: 'name' })).toBeNull();
    expect(getNicknameProblem({ ...base, mode: 'nickname' })).toBe('empty');
    expect(
      getNicknameProblem({ ...base, mode: 'nickname', nickname: 'a\u202Eb' }),
    ).toBe('invalid');
    expect(
      getNicknameProblem({
        ...base,
        mode: 'nickname',
        nickname: '밤의 개발자',
      }),
    ).toBeNull();
  });
});
