import 'server-only';
import { postSignedJson, type SignedPostConfig } from '@/lib/aws/signed-post';
import { createFakeTranslationRunner } from '@/lib/translation/fake-runner';
import type { TranslationRunnerKind } from '@/lib/translation/rules';

/**
 * 번역 실행기 (작업을 비동기로 시작만 하고 바로 돌아옴, 결과는 작업 행과 번역 행에 기록됨)
 * - start 가 예외를 던지면 요청 쪽이 작업을 runner_unavailable 로 실패 처리
 */
export interface TranslationRunner {
  start: (jobId: string) => Promise<void>;
}

// 번역 Lambda 호출 설정 (호출 전용 IAM 키는 작성 Lambda 와 같이 씀)
export const readTranslationLambdaConfig = (
  env: NodeJS.ProcessEnv = process.env,
): SignedPostConfig => {
  const apiUrl = env.TRANSLATION_API_URL;
  const accessKeyId = env.GENERATION_AWS_ACCESS_KEY_ID;
  const secretAccessKey = env.GENERATION_AWS_SECRET_ACCESS_KEY;

  if (!apiUrl || !accessKeyId || !secretAccessKey) {
    throw new Error(
      '번역 Lambda 호출 설정(TRANSLATION_API_URL, GENERATION_AWS_ACCESS_KEY_ID, GENERATION_AWS_SECRET_ACCESS_KEY)이 없습니다.',
    );
  }

  return {
    apiUrl,
    region: env.GENERATION_AWS_REGION ?? 'ap-northeast-2',
    accessKeyId,
    secretAccessKey,
  };
};

export const createLambdaTranslationRunner = (
  config: () => SignedPostConfig = readTranslationLambdaConfig,
): TranslationRunner => ({
  start: (jobId) => postSignedJson(config(), { jobId }, '번역 Lambda'),
});

export const getTranslationRunner = (
  kind: TranslationRunnerKind,
): TranslationRunner =>
  kind === 'lambda'
    ? createLambdaTranslationRunner()
    : createFakeTranslationRunner();
