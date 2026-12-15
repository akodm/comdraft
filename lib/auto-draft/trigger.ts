import {
  LENGTHS,
  SELECTABLE_POST_TYPES,
  TONES,
  type DraftKind,
  type Length,
  type PostType,
  type PromptOptions,
  type Tone,
} from '@/lib/studio/options';

// 커밋 제목 줄 맨 앞에 있어야 하는 트리거 태그 (소문자 고정)
export const TRIGGER_TAG = '[comdraft]';

// 게시할 때 번역 요청을 켜는 단어 (일반 글 초안의 게시 창 번역 체크박스 기본값)
export const TRANSLATE_WORD = 'translate';

// 커밋 메시지로 지정할 수 있는 옵션 (톤·글 종류·길이, 게시할 때 번역)
export interface TriggerOptions {
  tone?: Tone;
  postType?: PostType;
  length?: Length;
  // translate 단어가 있을 때만 true (없으면 저장소 설정을 따름)
  translate?: true;
  // 만들 초안 종류 단어 (post·log). 둘 다 없으면 둘 다 false
  targets: { post: boolean; log: boolean };
}

// 단어가 목록에 있으면 해당 값, 없으면 undefined
function pickValue<T extends string>(
  values: readonly T[],
  word: string,
): T | undefined {
  return values.find((value) => value === word);
}

// 제목 줄(첫 줄)이 트리거면 옵션, 아니면 null
export function parseTrigger(message: string): TriggerOptions | null {
  const firstLine = (message.split('\n', 1)[0] ?? '').replace(/\r$/, '');
  if (!firstLine.startsWith(TRIGGER_TAG)) return null;

  const rest = firstLine.slice(TRIGGER_TAG.length);
  // 태그 바로 뒤는 줄 끝이거나 공백/탭이어야 함
  if (rest !== '' && !/^[ \t]/.test(rest)) return null;

  const options: TriggerOptions = { targets: { post: false, log: false } };
  for (const token of rest.split(/\s+/)) {
    const word = token.toLowerCase();
    if (!word) continue;

    if (word === 'post') options.targets.post = true;
    else if (word === 'log') options.targets.log = true;
    else if (word === TRANSLATE_WORD) options.translate = true;

    const tone = pickValue(TONES, word);
    const postType = pickValue(SELECTABLE_POST_TYPES, word);
    const length = pickValue(LENGTHS, word);
    // 같은 종류는 먼저 나온 값 유지
    if (tone && options.tone === undefined) options.tone = tone;
    else if (postType && options.postType === undefined)
      options.postType = postType;
    else if (length && options.length === undefined) options.length = length;
  }
  return options;
}

// 기본 옵션 위에 트리거에서 지정된 값만 덮어쓴 새 객체 (필수 블록·모델은 그대로)
export function mergeTriggerOptions(
  base: PromptOptions,
  trigger: Omit<TriggerOptions, 'targets' | 'translate'>,
): PromptOptions {
  return {
    ...base,
    tone: trigger.tone ?? base.tone,
    postType: trigger.postType ?? base.postType,
    length: trigger.length ?? base.length,
  };
}

// 이 초안을 게시할 때 번역을 요청할지: 일반 글만, 트리거 단어나 저장소 설정 중 하나라도 켜져 있으면
export function shouldTranslateOnPublish(
  kind: DraftKind,
  trigger: Pick<TriggerOptions, 'translate'>,
  settingTranslate: boolean,
): boolean {
  return kind === 'post' && (trigger.translate === true || settingTranslate);
}

// 트리거 단어와 저장소의 comlog 사용 여부로 만들 초안 종류를 정함 (순서 고정: post, comlog)
// - comlog 꺼짐: 단어와 무관하게 일반 글 하나
// - comlog 켜짐: 단어 없음·log 만 → 회차, post 만 → 글, 둘 다 → 둘 다
export function resolveTriggerKinds(
  comlogEnabled: boolean,
  targets: TriggerOptions['targets'],
): DraftKind[] {
  if (!comlogEnabled) return ['post'];
  if (!targets.post) return ['comlog'];
  return targets.log ? ['post', 'comlog'] : ['post'];
}

/**
 * 묶음에서 건너뛸 "사용됨" 커밋을 셀 범위 (설계 §8.1)
 * - post_trigger: 일반 글 자동 초안 작업에 쓴 커밋 (지금 규칙)
 * - comlog: 회차 작업에 쓴 커밋 (트리거든 스튜디오 직접이든)
 * - both: 둘의 합 (post log 는 같은 묶음으로 두 작업을 만듦)
 */
export type ConsumedScope = 'post_trigger' | 'comlog' | 'both';

// 트리거가 만들 초안 종류 → 사용됨 범위
export function consumedScopeFor(kinds: readonly DraftKind[]): ConsumedScope {
  const post = kinds.includes('post');
  const comlog = kinds.includes('comlog');
  if (post && comlog) return 'both';
  return comlog ? 'comlog' : 'post_trigger';
}
