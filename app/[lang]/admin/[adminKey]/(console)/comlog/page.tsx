import { msg } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import {
  ADMIN_INPUT_CLASS,
  ADMIN_TITLE_CLASS,
} from '@/components/admin/admin-styles';
import AdminPagination from '@/components/admin/admin-pagination';
import AdminTable from '@/components/admin/admin-table';
import ConfirmActionButton from '@/components/admin/confirm-action-button';
import VisibilityLabel from '@/components/admin/visibility-label';
import { BRAND_BUTTON_CLASS } from '@/components/studio/studio-styles';
import {
  banComlogProject,
  unbanComlogProject,
} from '@/lib/actions/admin/comlog';
import { listComlogProjects } from '@/lib/admin/comlog-queries';
import { requireAdmin, requireAdminKey } from '@/lib/admin/guard';
import { ADMIN_PAGE_SIZE } from '@/lib/admin/pagination';
import { adminPath } from '@/lib/admin/path-key';
import { canPerform } from '@/lib/admin/roles';
import { getLocale, initLingui } from '@/lib/i18n/server';
import { parsePageParam } from '@/lib/posts/post-list';

interface AdminComlogPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

// 쿼리 값 (여러 번 들어오면 첫 값만, 너무 긴 값은 자름)
const readParam = (value: string | string[] | undefined): string => {
  const first = Array.isArray(value) ? value[0] : value;

  return (first ?? '').trim().slice(0, 100);
};

// 어드민 comlog 프로젝트 목록: 이름·소유자 검색, 숨기기·해제, 50개씩
export default async function AdminComlogPage({
  searchParams,
}: AdminComlogPageProps) {
  const i18n = await initLingui();
  const admin = await requireAdmin('view');

  const params = await searchParams;
  const q = readParam(params.q);
  const page = parsePageParam(params.page);
  const locale = await getLocale();
  const basePath = adminPath(locale, requireAdminKey(), 'comlog');
  const canModerate = canPerform(admin.role, 'comlog.ban');
  const { rows, total } = await listComlogProjects({ q, page });

  return (
    <div className="flex flex-col gap-6">
      <h1 className={ADMIN_TITLE_CLASS}>comlog</h1>

      <form
        method="get"
        action={basePath}
        className="flex max-w-2xl flex-wrap gap-2"
      >
        <input
          type="search"
          name="q"
          defaultValue={q}
          maxLength={100}
          aria-label={i18n._(msg`프로젝트 이름 또는 소유자 검색`)}
          placeholder={i18n._(msg`프로젝트 이름 또는 소유자`)}
          className={`${ADMIN_INPUT_CLASS} min-w-48 flex-1`}
        />
        <button type="submit" className={`h-10 shrink-0 ${BRAND_BUTTON_CLASS}`}>
          <Trans>검색</Trans>
        </button>
      </form>

      <AdminTable
        columns={[
          { key: 'name', label: <Trans>프로젝트</Trans> },
          { key: 'owner', label: <Trans>소유자</Trans> },
          {
            key: 'entries',
            label: <Trans>회차 수</Trans>,
            className: 'text-right',
          },
          { key: 'progress', label: <Trans>진행 상태</Trans> },
          { key: 'visibility', label: <Trans>공개 범위</Trans> },
          { key: 'status', label: <Trans>상태</Trans> },
          ...(canModerate
            ? [{ key: 'action', label: <Trans>조치</Trans> }]
            : []),
        ]}
        rows={rows.map((row) => ({
          id: row.id,
          cells: {
            name: <span className="font-medium">{row.name}</span>,
            owner: row.ownerGithubLogin ?? row.ownerEmail,
            entries: row.entryCount,
            progress:
              row.status === 'completed' ? (
                <Trans>완료</Trans>
              ) : (
                <Trans>진행 중</Trans>
              ),
            visibility: <VisibilityLabel visibility={row.visibility} />,
            status: (
              <span className="flex flex-wrap gap-1">
                {row.bannedAt ? (
                  <span
                    title={row.banReason ?? undefined}
                    className="border border-danger px-1.5 py-0.5 text-[11px] text-danger"
                  >
                    <Trans>숨김</Trans>
                  </span>
                ) : null}
                {row.enabled ? null : (
                  <span className="border border-line px-1.5 py-0.5 text-[11px] text-ink-muted">
                    <Trans>꺼짐</Trans>
                  </span>
                )}
                {row.bannedAt || !row.enabled ? null : '-'}
              </span>
            ),
            action: row.bannedAt ? (
              <ConfirmActionButton
                action={unbanComlogProject}
                label={i18n._(msg`숨김 해제`)}
                confirmLabel={i18n._(msg`해제`)}
                hidden={{ projectId: row.id }}
              />
            ) : (
              <ConfirmActionButton
                action={banComlogProject}
                label={i18n._(msg`숨기기`)}
                confirmLabel={i18n._(msg`숨기기`)}
                description={
                  <Trans>
                    프로젝트와 모든 회차가 공개 목록, 상세, 사이트맵에서 빠져요.
                  </Trans>
                }
                danger
                reasonField
                hidden={{ projectId: row.id }}
              />
            ),
          },
        }))}
        empty={<Trans>조건에 맞는 프로젝트가 없어요</Trans>}
      />

      <AdminPagination
        page={page}
        pageSize={ADMIN_PAGE_SIZE}
        total={total}
        basePath={basePath}
        query={{ q }}
      />
    </div>
  );
}
