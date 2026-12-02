import { describe, expect, it } from 'vitest';
import {
  toComlogProjectPatch,
  type ComlogProjectForm,
} from '@/lib/studio/comlog-project-form';

const form = (
  overrides: Partial<ComlogProjectForm> = {},
): ComlogProjectForm => ({
  name: '  comdraft  ',
  intro: '커밋으로 글을 씁니다',
  status: 'in_progress',
  techStack: ['next.js', 'postgres'],
  githubLinkVisible: true,
  demoUrl: ' https://comdraft.dev ',
  visibility: 'public',
  author: { mode: 'nickname', nickname: '  jun  ', showProfile: false },
  ...overrides,
});

describe('toComlogProjectPatch', () => {
  it('입력값을 저장할 값으로 (이름·데모 주소·별명 정리)', () => {
    expect(
      toComlogProjectPatch(form(), { isPrivateRepository: false }),
    ).toEqual({
      status: 'ok',
      patch: {
        name: 'comdraft',
        intro: '커밋으로 글을 씁니다',
        status: 'in_progress',
        techStack: ['next.js', 'postgres'],
        githubLinkVisible: true,
        demoUrl: 'https://comdraft.dev',
        visibility: 'public',
        authorDisplay: {
          mode: 'nickname',
          nickname: 'jun',
          showProfile: false,
        },
      },
    });
  });

  it('빈 데모 주소는 지움, 별명 방식이 아니면 별명은 null', () => {
    const result = toComlogProjectPatch(
      form({
        demoUrl: '   ',
        author: { mode: 'login', nickname: 'old', showProfile: true },
      }),
      { isPrivateRepository: false },
    );

    expect(result.status === 'ok' && result.patch.demoUrl).toBeNull();
    expect(result.status === 'ok' && result.patch.authorDisplay).toEqual({
      mode: 'login',
      nickname: null,
      showProfile: true,
    });
  });

  it('비공개 저장소면 GitHub 링크 설정은 보내지 않음 (저장된 값을 바꾸지 않음)', () => {
    const result = toComlogProjectPatch(form(), { isPrivateRepository: true });

    expect(result.status).toBe('ok');
    expect(result.status === 'ok' && 'githubLinkVisible' in result.patch).toBe(
      false,
    );
  });

  it('이름이 비었거나 60자를 넘으면 name', () => {
    expect(
      toComlogProjectPatch(form({ name: '  ' }), {
        isPrivateRepository: false,
      }),
    ).toEqual({ status: 'invalid', problem: 'name' });
    expect(
      toComlogProjectPatch(form({ name: 'a'.repeat(61) }), {
        isPrivateRepository: false,
      }),
    ).toEqual({ status: 'invalid', problem: 'name' });
  });

  it('소개가 2000자를 넘으면 intro', () => {
    expect(
      toComlogProjectPatch(form({ intro: '가'.repeat(2001) }), {
        isPrivateRepository: false,
      }),
    ).toEqual({ status: 'invalid', problem: 'intro' });
  });

  it('http/https 가 아닌 데모 주소는 demo_url', () => {
    expect(
      toComlogProjectPatch(form({ demoUrl: 'javascript:alert(1)' }), {
        isPrivateRepository: false,
      }),
    ).toEqual({ status: 'invalid', problem: 'demo_url' });
  });

  it('별명 방식인데 별명이 비었으면 nickname', () => {
    expect(
      toComlogProjectPatch(
        form({
          author: { mode: 'nickname', nickname: ' ', showProfile: true },
        }),
        { isPrivateRepository: false },
      ),
    ).toEqual({ status: 'invalid', problem: 'nickname' });
  });
});
