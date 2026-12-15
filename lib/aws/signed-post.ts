import 'server-only';
import { AwsClient } from 'aws4fetch';

/**
 * API Gateway(REST, IAM 인증)에 SigV4 서명한 JSON POST (Lambda 비동기 호출용)
 * - 호출 전용 IAM 사용자(comdraft-generation-invoker) 키로 서명
 * - 202 가 아니면 예외 (본문은 오류 메시지나 로그에 넣지 않음)
 */

// API Gateway 응답 대기 시간 (비동기 호출이라 보통 바로 돌아옴)
const REQUEST_TIMEOUT_MS = 10_000;

export interface SignedPostConfig {
  apiUrl: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export const postSignedJson = async (
  { apiUrl, region, accessKeyId, secretAccessKey }: SignedPostConfig,
  body: unknown,
  label: string,
  fetchImpl?: typeof fetch,
) => {
  const client = new AwsClient({
    accessKeyId,
    secretAccessKey,
    region,
    service: 'execute-api',
  });

  const signed = await client.sign(apiUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  const response = await (fetchImpl ?? fetch)(signed, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    cache: 'no-store',
  });

  if (response.status !== 202) {
    throw new Error(`${label} 호출 실패 (${response.status})`);
  }
};
