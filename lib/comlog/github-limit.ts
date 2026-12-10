import 'server-only';
import { incrementRateLimit } from '@/lib/rate-limit';

/**
 * comlog 가 GitHub 저장소 정보를 다시 읽는 횟수 제한 (사용자당)
 * - comlog 켜기, 소개 저장, 소개 화면 열기, 회차 게시가 저장소 공개 여부를 GitHub 에 다시 물음
 * - GitHub 호출 한도는 설치(계정·조직) 단위라, 한 사용자가 반복 호출로 다 쓰면
 *   같은 설치를 쓰는 다른 사용자의 커밋 목록·자동 초안이 막힘
 * - 거절된 시도도 셈 (먼저 올리고 비교)
 */
export const COMLOG_GITHUB_HOURLY_LIMIT = 30;
const COMLOG_GITHUB_WINDOW_MS = 60 * 60 * 1000;

// 이번 GitHub 확인을 세고 한도 안이면 true
export async function consumeComlogGithubCheck(
  userId: string,
): Promise<boolean> {
  const count = await incrementRateLimit(
    `comlog-github:${userId}`,
    COMLOG_GITHUB_WINDOW_MS,
  );

  return count <= COMLOG_GITHUB_HOURLY_LIMIT;
}
