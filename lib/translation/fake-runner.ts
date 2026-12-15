import 'server-only';
import { after } from 'next/server';
import { reportError } from '@/lib/observability/report-error';
import { applySegments, extractSegments } from '@/lib/translation/segments';
import {
  claimTranslationJob,
  failTranslationJob,
  saveMachineTranslation,
} from '@/lib/translation/store';
import type { TranslationRunner } from '@/lib/translation/runner';

/**
 * 가짜 번역 실행기 (로컬 확인용, TRANSLATION_RUNNER=fake 일 때만, LLM 호출 없음)
 * - 응답 뒤(after) 잠시 기다렸다가 running → 조각마다 "[EN] " 같은 언어 표시를 붙인 "번역" → 같은 저장 규칙으로 저장
 * - 태그는 그대로 두므로 검증·재조립 경로를 실제 번역과 똑같이 탐
 */

const FAKE_DELAY_MS = 3000;
const FAKE_USAGE = { tokens: 1_000, cost: 0 };

const runFakeTranslation = async (jobId: string) => {
  await new Promise((resolve) => setTimeout(resolve, FAKE_DELAY_MS));

  const job = await claimTranslationJob(jobId);

  if (!job) {
    return;
  }

  const prefix = `[${job.targetLocale.toUpperCase()}] `;
  const translated = extractSegments(job.source).map((segment) => ({
    id: segment.id,
    text: prefix + segment.text,
  }));

  await saveMachineTranslation(
    jobId,
    applySegments(job.source, translated).content,
    FAKE_USAGE,
  );
};

export const createFakeTranslationRunner = (): TranslationRunner => ({
  start: async (jobId) => {
    after(() =>
      runFakeTranslation(jobId).catch(async (error: unknown) => {
        reportError(error, 'translation.fake-runner', { jobId });
        await failTranslationJob(jobId, 'llm_failed');
      }),
    );
  },
});
