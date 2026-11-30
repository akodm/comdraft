import 'server-only';
// adminPath 가 이미 로케일 접두사를 붙이므로 여기서만 redirect 를 직접 사용
// eslint-disable-next-line no-restricted-imports
import { forbidden, redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { getRequestLocale } from '@/lib/i18n/request';
import {
  ADMIN_REQUEST_HEADER,
  adminPath,
  isValidAdminKey,
  matchesAdminKey,
} from '@/lib/admin/path-key';
import { type AdminAction, canPerform } from '@/lib/admin/roles';
import { type AdminSessionContext, getAdminSession } from '@/lib/admin/session';

// 어드민 주소 키 (설정이 없거나 형식이 틀리면 어드민 전체 403)
export function requireAdminKey(): string {
  const key = process.env.ADMIN_PATH_KEY;

  if (!isValidAdminKey(key)) {
    forbidden();
  }

  return key;
}

/**
 * 어드민 세션 없이 부를 수 있는 서버 액션(로그인) 전용: 어드민 주소(키 확인)를 거친 요청인지 확인
 * - 서버 액션은 액션 ID만 알면 어느 주소로든 보낼 수 있어서, 주소 키 검사를 건너뛸 수 있음
 * - proxy 가 키를 확인한 요청에만 붙인 헤더가 실제 키와 같아야 통과
 */
export async function requireAdminRequest(): Promise<string> {
  const key = requireAdminKey();
  const forwarded = (await headers()).get(ADMIN_REQUEST_HEADER) ?? '';

  if (!matchesAdminKey(forwarded, key)) {
    forbidden();
  }

  return key;
}

// 현재 요청 로케일의 어드민 화면으로 이동
export async function redirectToAdmin(
  key: string,
  sub?: string,
): Promise<never> {
  redirect(adminPath(await getRequestLocale(), key, sub));
}

/**
 * 콘솔 화면·서버 액션 공용 권한 검사 (서버 액션의 검사가 기준)
 * - 세션 없음 → 로그인 화면, 임시 비밀번호 단계 → 변경 화면, 권한 없음 → 403
 */
export async function requireAdmin(
  action: AdminAction,
): Promise<AdminSessionContext> {
  const key = requireAdminKey();
  const session = await getAdminSession();

  if (!session) {
    return redirectToAdmin(key, 'login');
  }

  if (session.next === 'password') {
    return redirectToAdmin(key, 'password');
  }

  if (!canPerform(session.role, action)) {
    forbidden();
  }

  return session;
}

/**
 * 비밀번호 변경 화면·변경 액션·로그아웃 전용 (로그인만 확인)
 * - 임시 비밀번호 단계와 콘솔에서 바꾸는 경우를 모두 통과시키고 session.next 로 구분
 */
export async function requireAdminPasswordStep(): Promise<AdminSessionContext> {
  const key = requireAdminKey();
  const session = await getAdminSession();

  if (!session) {
    return redirectToAdmin(key, 'login');
  }

  return session;
}
