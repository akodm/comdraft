import { msg } from '@lingui/core/macro';
import type { MessageDescriptor } from '@lingui/core';
import {
  isGenerationModel,
  type GenerationModel,
} from '@/lib/generation/contract';

/**
 * 작성 요청 기본 옵션 (프롬프트 입력창 위의 프리셋)
 * - 서버(요청 검증, 저장)와 클라이언트(옵션 UI)가 같은 값을 사용
 * - 라벨은 Lingui 메시지 디스크립터로 두고 화면에서 i18n._() 으로 번역
 */

export const TONES = ['plain', 'friendly', 'professional'] as const;
export type Tone = (typeof TONES)[number];

// 저장·검증용 (worklog 는 comlog 회차 전용이라 옛 기록을 읽을 수 있도록 포함)
export const POST_TYPES = [
  'experience',
  'lecture',
  'experiment',
  'worklog',
] as const;
export type PostType = (typeof POST_TYPES)[number];

// 화면 선택·커밋 트리거용 (worklog 는 사용자가 직접 고르지 않음)
export const SELECTABLE_POST_TYPES = [
  'experience',
  'lecture',
  'experiment',
] as const;

// 초안 종류: 일반 블로그 글 / comlog 회차
export const DRAFT_KINDS = ['post', 'comlog'] as const;
export type DraftKind = (typeof DRAFT_KINDS)[number];

export const LENGTHS = ['short', 'medium', 'long'] as const;
export type Length = (typeof LENGTHS)[number];

// 초안에 반드시 들어가야 하는 블록 (기술 용어라 라벨은 번역하지 않음)
export const REQUIRED_BLOCKS = [
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'list',
  'code',
  'blockquote',
] as const;
export type RequiredBlock = (typeof REQUIRED_BLOCKS)[number];

export const REQUIRED_BLOCK_LABELS: Record<RequiredBlock, string> = {
  h1: 'H1',
  h2: 'H2',
  h3: 'H3',
  h4: 'H4',
  h5: 'H5',
  h6: 'H6',
  list: 'List',
  code: 'Code',
  blockquote: 'Block-Quote',
};

export const TONE_LABELS: Record<Tone, MessageDescriptor> = {
  plain: msg`담백하게`,
  friendly: msg`친근하게`,
  professional: msg`전문적으로`,
};

export const POST_TYPE_LABELS: Record<PostType, MessageDescriptor> = {
  experience: msg`경험`,
  lecture: msg`강의`,
  experiment: msg`실험`,
  worklog: msg`작업 기록`,
};

export const LENGTH_LABELS: Record<Length, MessageDescriptor> = {
  short: msg`짧게`,
  medium: msg`중간`,
  long: msg`길게`,
};

export interface PromptOptions {
  tone: Tone;
  postType: PostType;
  length: Length;
  requiredBlocks: RequiredBlock[];
  model: GenerationModel;
}

export const DEFAULT_PROMPT_OPTIONS: PromptOptions = {
  tone: 'plain',
  postType: 'experience',
  length: 'medium',
  requiredBlocks: ['h2', 'list', 'code'],
  model: 'haiku',
};

const isOneOf = <T extends string>(
  values: readonly T[],
  value: unknown,
): value is T => {
  return values.includes(value as T);
};

/**
 * 클라이언트에서 받은(또는 DB 에 저장된) 옵션 값을 검증
 * - 알 수 없는 값은 null (요청 거부), 필수 블록은 중복 제거 후 정의된 순서로 정렬
 */
export const parsePromptOptions = (value: unknown): PromptOptions | null => {
  if (typeof value !== 'object' || value === null) {
    return null;
  }

  const { tone, postType, length, requiredBlocks, model } = value as Record<
    string,
    unknown
  >;
  // 옛 화면이나 저장된 옛 작업에는 model 이 없으므로 기본 모델로 채움 (값이 있는데 목록 밖이면 거부)
  const resolvedModel = model ?? DEFAULT_PROMPT_OPTIONS.model;

  if (
    !isOneOf(TONES, tone) ||
    !isOneOf(POST_TYPES, postType) ||
    !isOneOf(LENGTHS, length) ||
    !isGenerationModel(resolvedModel) ||
    !Array.isArray(requiredBlocks) ||
    !requiredBlocks.every((block) => isOneOf(REQUIRED_BLOCKS, block))
  ) {
    return null;
  }

  return {
    tone,
    postType,
    length,
    requiredBlocks: REQUIRED_BLOCKS.filter((block) =>
      requiredBlocks.includes(block),
    ),
    model: resolvedModel,
  };
};

/**
 * 저장소 기본 옵션(자동 초안 설정) 저장용 검증
 * - 기본 옵션은 일반 글 트리거에 쓰이므로 화면에서 고를 수 있는 글 종류만 받음 (worklog 는 회차 전용)
 */
export const parseSelectablePromptOptions = (
  value: unknown,
): PromptOptions | null => {
  const options = parsePromptOptions(value);

  return options && isOneOf(SELECTABLE_POST_TYPES, options.postType)
    ? options
    : null;
};

/**
 * 초안 종류에 맞게 옵션을 확정
 * - comlog 회차는 글 종류 worklog·길이 short 로 고정 (사용자 옵션 무시)
 * - 일반 글에 worklog 가 들어오면 맞지 않는 조합이라 null
 */
export const applyDraftKindOptions = (
  kind: DraftKind,
  options: PromptOptions,
): PromptOptions | null => {
  if (kind === 'comlog') {
    return fitOptionsToKind(kind, options);
  }
  return options.postType === 'worklog' ? null : options;
};

/**
 * 화면(기본 옵션)에서 보여 줄 옵션
 * - comlog 회차: 글 종류·길이를 고정 값으로 (화면은 읽기 전용으로 보여 줌)
 * - 일반 글: 저장된 worklog 처럼 고를 수 없는 글 종류는 기본값으로 (선택이 비지 않고, 보내도 거부되지 않게)
 */
export const fitOptionsToKind = (
  kind: DraftKind,
  options: PromptOptions,
): PromptOptions => {
  if (kind === 'comlog') {
    return { ...options, postType: 'worklog', length: 'short' };
  }

  return options.postType === 'worklog'
    ? { ...options, postType: DEFAULT_PROMPT_OPTIONS.postType }
    : options;
};
