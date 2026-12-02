import { describe, expect, it, vi } from 'vitest';

// vitest 는 Lingui 매크로를 변환하지 않으므로 라벨 정의만 통과시킴
vi.mock('@lingui/core/macro', () => ({ msg: (id: unknown) => id }));

import {
  applyDraftKindOptions,
  DEFAULT_PROMPT_OPTIONS,
  fitOptionsToKind,
  parsePromptOptions,
  parseSelectablePromptOptions,
} from '@/lib/studio/options';

const base = {
  tone: 'plain',
  postType: 'experience',
  length: 'medium',
  requiredBlocks: ['h2'],
};

describe('parsePromptOptions 의 model', () => {
  it('model 이 없으면 haiku 로 채운다', () => {
    expect(parsePromptOptions(base)?.model).toBe('haiku');
  });

  it('모르는 model 은 거부한다', () => {
    expect(parsePromptOptions({ ...base, model: 'gpt' })).toBeNull();
  });

  it('sonnet 은 그대로 받는다', () => {
    expect(parsePromptOptions({ ...base, model: 'sonnet' })?.model).toBe(
      'sonnet',
    );
  });

  it('기본 옵션의 model 은 haiku 다', () => {
    expect(DEFAULT_PROMPT_OPTIONS.model).toBe('haiku');
  });
});

describe('작업 기록(worklog) 글 종류', () => {
  it('저장된 worklog 옵션도 읽는다', () => {
    expect(parsePromptOptions({ ...base, postType: 'worklog' })).not.toBeNull();
  });
});

describe('applyDraftKindOptions', () => {
  it('comlog 는 글 종류 worklog·길이 short 로 고정한다', () => {
    expect(
      applyDraftKindOptions('comlog', {
        ...DEFAULT_PROMPT_OPTIONS,
        postType: 'lecture',
        length: 'long',
      }),
    ).toEqual({
      ...DEFAULT_PROMPT_OPTIONS,
      postType: 'worklog',
      length: 'short',
    });
  });

  it('post 는 옵션을 그대로 돌려준다', () => {
    expect(applyDraftKindOptions('post', DEFAULT_PROMPT_OPTIONS)).toEqual(
      DEFAULT_PROMPT_OPTIONS,
    );
  });

  it('post 인데 worklog 면 null', () => {
    expect(
      applyDraftKindOptions('post', {
        ...DEFAULT_PROMPT_OPTIONS,
        postType: 'worklog',
      }),
    ).toBeNull();
  });
});

describe('fitOptionsToKind (화면에서 고를 옵션)', () => {
  it('comlog 는 작업 기록·짧게로 고정하고 나머지는 그대로', () => {
    expect(
      fitOptionsToKind('comlog', {
        ...DEFAULT_PROMPT_OPTIONS,
        tone: 'friendly',
        postType: 'lecture',
        length: 'long',
      }),
    ).toEqual({
      ...DEFAULT_PROMPT_OPTIONS,
      tone: 'friendly',
      postType: 'worklog',
      length: 'short',
    });
  });

  it('일반 글에 저장된 worklog 는 기본 글 종류로 (고를 수 없는 값이 선택된 채 남지 않게)', () => {
    expect(
      fitOptionsToKind('post', {
        ...DEFAULT_PROMPT_OPTIONS,
        postType: 'worklog',
        length: 'short',
      }),
    ).toEqual({
      ...DEFAULT_PROMPT_OPTIONS,
      postType: DEFAULT_PROMPT_OPTIONS.postType,
      length: 'short',
    });
  });

  it('일반 글의 고를 수 있는 값은 그대로', () => {
    const options = { ...DEFAULT_PROMPT_OPTIONS, postType: 'lecture' as const };

    expect(fitOptionsToKind('post', options)).toBe(options);
  });
});

describe('parseSelectablePromptOptions (저장소 기본 옵션 저장)', () => {
  it('고를 수 있는 글 종류면 검증한 옵션을 돌려준다', () => {
    expect(parseSelectablePromptOptions(base)).toEqual(
      parsePromptOptions(base),
    );
  });

  it('worklog 처럼 고를 수 없는 글 종류는 거부 (일반 글 트리거가 worklog 로 돌지 않게)', () => {
    expect(
      parseSelectablePromptOptions({ ...base, postType: 'worklog' }),
    ).toBeNull();
  });

  it('형식이 틀리면 null', () => {
    expect(parseSelectablePromptOptions(null)).toBeNull();
    expect(parseSelectablePromptOptions({ ...base, tone: 'x' })).toBeNull();
  });
});
