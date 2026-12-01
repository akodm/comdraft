import { notFound } from 'next/navigation';
import StudioShell from '@/components/studio/studio-shell';
import { requireSession } from '@/lib/auth/session';
import { initLingui } from '@/lib/i18n/server';
import { applyPendingDraftJobs } from '@/lib/generation/jobs';
import {
  getStudioComlog,
  getStudioRepository,
  listStudioDrafts,
} from '@/lib/studio/queries';

interface StudioLayoutProps {
  children: React.ReactNode;
  params: Promise<{ repositoryId: string }>;
}

/**
 * 초안 작성 스튜디오 (저장소별, 초안 화면과 comlog 프로젝트 소개 화면이 함께 씀)
 * - 로그인 + 온보딩 완료 사용자만, 본인이 연동한 저장소만 열 수 있음 (아니면 404)
 * - 사이드바(초안 목록, 회차, 커밋 내역)는 레이아웃에 두어 초안을 옮겨 다녀도 유지
 */
export default async function StudioLayout({
  children,
  params,
}: StudioLayoutProps) {
  await initLingui();
  const { user } = await requireSession();
  const { repositoryId } = await params;
  const repository = await getStudioRepository(user.id, repositoryId);

  if (!repository) {
    notFound();
  }

  // 화면 밖에서 끝난 초안 작성(자동 초안 등)을 먼저 반영해 목록에 제목이 보이게 함
  await applyPendingDraftJobs(user.id, repository.id);
  const [drafts, comlog] = await Promise.all([
    listStudioDrafts(user.id, repository.id),
    getStudioComlog(user.id, repository.id),
  ]);

  return (
    <StudioShell
      repository={{ ...repository, comlog }}
      drafts={drafts}
      userName={user.name}
    >
      {children}
    </StudioShell>
  );
}
