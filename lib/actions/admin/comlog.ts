'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin, requireAdminKey } from '@/lib/admin/guard';
import {
  parseComlogBanInput,
  type ComlogBanAction,
} from '@/lib/admin/comlog-ban';
import { setComlogProjectBan } from '@/lib/admin/comlog-queries';
import { adminPath } from '@/lib/admin/path-key';
import { getRequestLocale } from '@/lib/i18n/request';

const readField = (formData: FormData, name: string): string => {
  const value = formData.get(name);

  return typeof value === 'string' ? value : '';
};

// 권한 확인 → 입력 검증 → 숨기기·해제 (두 액션의 공통 흐름)
const apply = async (
  formData: FormData,
  action: ComlogBanAction,
): Promise<void> => {
  const admin = await requireAdmin(
    action === 'ban' ? 'comlog.ban' : 'comlog.unban',
  );
  const projectId = readField(formData, 'projectId').trim();

  if (!projectId) {
    throw new Error('invalid_project');
  }

  const input = parseComlogBanInput(action, readField(formData, 'reason'));

  if (!input) {
    throw new Error('invalid_reason');
  }

  const result = await setComlogProjectBan(
    projectId,
    input.action,
    input.reason,
    admin.adminId,
  );

  if (result === 'not_found') {
    throw new Error('unknown_project');
  }

  revalidatePath(
    adminPath(await getRequestLocale(), requireAdminKey(), 'comlog'),
  );
};

/** comlog 프로젝트 숨기기: 공개 목록·프로젝트·회차·사이트맵에서 모두 빠짐 */
export async function banComlogProject(formData: FormData): Promise<void> {
  await apply(formData, 'ban');
}

/** comlog 프로젝트 숨김 해제 */
export async function unbanComlogProject(formData: FormData): Promise<void> {
  await apply(formData, 'unban');
}
