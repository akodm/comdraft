import type { JSONContent } from '@tiptap/core';

/**
 * 게시글 번역 작업 계약 (comdraft-lambda 의 src/translation/contract.ts 와 같게 유지)
 * - 상태, 실패 사유 코드, 제한 값이 바뀌면 양쪽을 함께 수정
 */

// 작업 상태 (post_translation_job.status)
export const TRANSLATION_STATUSES = [
  'queued',
  'running',
  'completed',
  'failed',
] as const;
export type TranslationJobStatus = (typeof TRANSLATION_STATUSES)[number];

// 요청 거절·작업 실패 사유 (본문 없이 코드만 저장)
export const TRANSLATION_ERROR_CODES = [
  // 번역 실행기가 설정되지 않은 환경
  'translation_disabled',
  // 글이 없거나 주인이 아니거나 일반 글이 아니거나 원문 행이 없음
  'not_found',
  'post_banned',
  'user_banned',
  'service_paused',
  // 번역할 글자 수가 상한을 넘음
  'too_long',
  // 최근 24시간 요청 수 제한
  'daily_limit',
  // 같은 글·언어로 새 요청이 들어와 대체됨
  'superseded',
  'runner_unavailable',
  'timed_out',
  // 번역 중에 원문이 다시 게시됨
  'source_changed',
  // 번역 결과가 원문 구조와 맞지 않음
  'invalid_output',
  'llm_failed',
] as const;
export type TranslationErrorCode = (typeof TRANSLATION_ERROR_CODES)[number];

export const isTranslationErrorCode = (
  value: unknown,
): value is TranslationErrorCode =>
  TRANSLATION_ERROR_CODES.some((code) => code === value);

// 번역할 글자 수 상한 (코드와 태그 제외)
export const TRANSLATION_MAX_CHARS = 30_000;
// 사용자당 최근 24시간 요청 수
export const TRANSLATION_DAILY_LIMIT = 10;
// 이보다 오래 진행 중인 작업은 실패(timed_out)로 봄 (Lambda 제한 300초보다 넉넉히)
export const TRANSLATION_STALE_MS = 15 * 60 * 1000;

// 요청할 때 작업 행에 넣는 원문 스냅숏 (post_translation_job.source)
export interface TranslationSource {
  content: JSONContent;
}
