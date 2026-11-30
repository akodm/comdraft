import { timingSafeEqual } from 'node:crypto';
import type { Locale } from '@/lib/i18n/config';

const ADMIN_KEY_PATTERN = /^[A-Za-z0-9_-]{16,}$/;

// proxy 가 주소 키를 확인한 어드민 요청에만 붙여 넘기는 내부 요청 헤더 (값: 확인된 주소 키)
// - 바깥에서 보낸 같은 이름의 헤더는 proxy 가 항상 지움
// - proxy 를 거치지 않는 경로로 와도 주소 키를 모르면 맞는 값을 만들 수 없음
export const ADMIN_REQUEST_HEADER = 'x-comdraft-admin-key';

export type AdminPathDecision = 'not_admin' | 'allow' | 'forbidden';

export function isValidAdminKey(key: string | undefined): key is string {
  return typeof key === 'string' && ADMIN_KEY_PATTERN.test(key);
}

// 길이가 다르면 같은 길이의 더미와 비교해 길이 차이로 인한 시간 편차를 줄임
export function matchesAdminKey(
  candidate: string,
  key: string | undefined,
): boolean {
  if (!isValidAdminKey(key)) {
    return false;
  }

  const expected = Buffer.from(key);
  const actual = Buffer.from(candidate);

  if (actual.length !== expected.length) {
    timingSafeEqual(expected, Buffer.alloc(expected.length));

    return false;
  }

  return timingSafeEqual(actual, expected);
}

/**
 * 로케일을 뗀 경로(splitLocalePath 결과)가 어드민 경로인지, 주소 키가 맞는지 판단
 * - 키 세그먼트는 디코딩 없이 원문 그대로 비교 (퍼센트 인코딩된 키는 거부)
 */
export function getAdminPathDecision(
  path: string,
  key: string | undefined,
): AdminPathDecision {
  const [, first, second = ''] = path.split('/');

  if (first !== 'admin') {
    return 'not_admin';
  }

  return matchesAdminKey(second, key) ? 'allow' : 'forbidden';
}

/**
 * 어드민 화면 주소 (끝 슬래시 없음)
 * @example adminPath('ko', key, 'login') // '/ko/admin/<key>/login'
 */
export function adminPath(lang: Locale, key: string, sub?: string): string {
  const base = `/${lang}/admin/${key}`;

  return sub ? `${base}/${sub}` : base;
}
