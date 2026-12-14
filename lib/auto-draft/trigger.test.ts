import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PROMPT_OPTIONS } from '@/lib/studio/options';
import {
  consumedScopeFor,
  mergeTriggerOptions,
  parseTrigger,
  resolveTriggerKinds,
  shouldTranslateOnPublish,
} from '@/lib/auto-draft/trigger';

// options.ts 가 Lingui 매크로를 쓰므로 테스트에서는 대체한다
vi.mock('@lingui/core/macro', () => ({ msg: (id: unknown) => id }));

const NO_TARGETS = { post: false, log: false };

describe('parseTrigger', () => {
  it('태그만 있으면 빈 옵션', () => {
    expect(parseTrigger('[comdraft]')).toEqual({ targets: NO_TARGETS });
  });

  it('옵션 단어를 읽는다', () => {
    expect(parseTrigger('[comdraft] friendly short')).toEqual({
      tone: 'friendly',
      length: 'short',
      targets: NO_TARGETS,
    });
  });

  it('공백·탭 연속과 대소문자를 허용한다', () => {
    expect(parseTrigger('[comdraft]  LECTURE\tlong')).toEqual({
      postType: 'lecture',
      length: 'long',
      targets: NO_TARGETS,
    });
  });

  it('같은 종류는 앞의 값을 쓴다', () => {
    expect(parseTrigger('[comdraft] short long')).toEqual({
      length: 'short',
      targets: NO_TARGETS,
    });
  });

  it('translate 단어가 있으면 게시할 때 번역 요청을 켠다 (대소문자 무관, 다른 옵션과 함께)', () => {
    expect(parseTrigger('[comdraft] translate')).toEqual({
      translate: true,
      targets: NO_TARGETS,
    });
    expect(parseTrigger('[comdraft] post Translate short')).toEqual({
      translate: true,
      length: 'short',
      targets: { post: true, log: false },
    });
    expect(parseTrigger('[comdraft] translated')).toEqual({
      targets: NO_TARGETS,
    });
  });

  it('모르는 단어는 무시한다', () => {
    expect(parseTrigger('[comdraft] hello short')).toEqual({
      length: 'short',
      targets: NO_TARGETS,
    });
  });

  it('첫 줄만 본다', () => {
    expect(parseTrigger('[comdraft] plain\n\nbody short')).toEqual({
      tone: 'plain',
      targets: NO_TARGETS,
    });
    expect(parseTrigger('[comdraft] plain\r\nbody short')).toEqual({
      tone: 'plain',
      targets: NO_TARGETS,
    });
  });

  it('태그 뒤가 줄 끝일 때 줄바꿈도 허용한다', () => {
    expect(parseTrigger('[comdraft]\nbody short')).toEqual({
      targets: NO_TARGETS,
    });
  });

  it.each(['[Comdraft]', '[comdraft]x', 'fix [comdraft]', ' [comdraft]', ''])(
    '트리거가 아니면 null: %j',
    (message) => {
      expect(parseTrigger(message)).toBeNull();
    },
  );
});

describe('parseTrigger 의 글 종류 단어', () => {
  it('post·log 를 대소문자 무시하고 읽는다', () => {
    expect(parseTrigger('[comdraft] post LOG friendly')).toEqual({
      tone: 'friendly',
      targets: { post: true, log: true },
    });
  });

  it('worklog 는 글 종류로 고르지 않는다', () => {
    expect(parseTrigger('[comdraft] worklog')?.postType).toBeUndefined();
  });
});

describe('resolveTriggerKinds', () => {
  const none = { post: false, log: false };
  const post = { post: true, log: false };
  const log = { post: false, log: true };
  const both = { post: true, log: true };

  it('comlog 켜짐: 단어 없음·log 는 comlog', () => {
    expect(resolveTriggerKinds(true, none)).toEqual(['comlog']);
    expect(resolveTriggerKinds(true, log)).toEqual(['comlog']);
  });

  it('comlog 켜짐: post 는 post, 둘 다면 post 먼저', () => {
    expect(resolveTriggerKinds(true, post)).toEqual(['post']);
    expect(resolveTriggerKinds(true, both)).toEqual(['post', 'comlog']);
  });

  it('comlog 꺼짐: 항상 post 하나', () => {
    for (const targets of [none, post, log, both]) {
      expect(resolveTriggerKinds(false, targets)).toEqual(['post']);
    }
  });
});

describe('consumedScopeFor', () => {
  it('만들 종류에 맞는 사용됨 범위', () => {
    expect(consumedScopeFor(['post'])).toBe('post_trigger');
    expect(consumedScopeFor(['comlog'])).toBe('comlog');
    expect(consumedScopeFor(['post', 'comlog'])).toBe('both');
  });
});

describe('mergeTriggerOptions', () => {
  it('트리거에 지정된 값만 바꾼다', () => {
    const merged = mergeTriggerOptions(DEFAULT_PROMPT_OPTIONS, {
      length: 'long',
    });
    expect(merged).toEqual({ ...DEFAULT_PROMPT_OPTIONS, length: 'long' });
    expect(merged).not.toBe(DEFAULT_PROMPT_OPTIONS);
  });
});

describe('shouldTranslateOnPublish', () => {
  it('일반 글은 트리거 단어나 저장소 설정 중 하나라도 켜져 있으면 true', () => {
    expect(shouldTranslateOnPublish('post', {}, false)).toBe(false);
    expect(shouldTranslateOnPublish('post', { translate: true }, false)).toBe(
      true,
    );
    expect(shouldTranslateOnPublish('post', {}, true)).toBe(true);
  });

  it('회차는 번역하지 않음', () => {
    expect(shouldTranslateOnPublish('comlog', { translate: true }, true)).toBe(
      false,
    );
  });
});
