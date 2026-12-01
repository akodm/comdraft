import { notFound } from 'next/navigation';
import ComlogProjectEditor from '@/components/studio/comlog-project-editor';
import { requireSession } from '@/lib/auth/session';
import {
  getComlogProject,
  refreshProjectRepoPrivacy,
} from '@/lib/comlog/store';
import { initLingui } from '@/lib/i18n/server';
import { getComlogEditorData } from '@/lib/studio/comlog-editor';
import { getStudioRepository } from '@/lib/studio/queries';

interface ComlogProjectPageProps {
  params: Promise<{ repositoryId: string }>;
}

// comlog 프로젝트 소개 편집 (편집기 자리에 표시, comlog 를 켠 적이 없으면 404)
export default async function ComlogProjectPage({
  params,
}: ComlogProjectPageProps) {
  await initLingui();
  const { user } = await requireSession();
  const { repositoryId } = await params;

  // 프로젝트가 없으면 GitHub 를 부르지 않고 바로 404
  if (
    !(await getStudioRepository(user.id, repositoryId)) ||
    !(await getComlogProject(user.id, repositoryId))
  ) {
    notFound();
  }

  // GitHub 링크 켜기 가능 여부가 저장소 공개 여부를 따르므로 열 때 맞춤 (실패해도 기존 값으로 진행)
  await refreshProjectRepoPrivacy(user.id, repositoryId);
  const data = await getComlogEditorData(user.id, repositoryId);

  if (!data) {
    notFound();
  }

  return <ComlogProjectEditor data={data} />;
}
