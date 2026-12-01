import { notFound } from 'next/navigation';
import StudioWorkspace from '@/components/studio/studio-workspace';
import { requireSession } from '@/lib/auth/session';
import { getComlogProject } from '@/lib/comlog/store';
import { getAllowedModels } from '@/lib/generation/models';
import { initLingui } from '@/lib/i18n/server';
import { getRecommendPreset } from '@/lib/studio/comlog-editor';
import { getStudioRepository } from '@/lib/studio/queries';

interface NewComlogEntryPageProps {
  params: Promise<{ repositoryId: string }>;
}

// 새 회차: 새 초안과 같은 화면, 작성 요청을 보내면 회차 종류의 초안이 만들어짐 (comlog 가 켜져 있을 때만)
export default async function NewComlogEntryPage({
  params,
}: NewComlogEntryPageProps) {
  await initLingui();
  const { user } = await requireSession();
  const { repositoryId } = await params;

  if (
    !(await getStudioRepository(user.id, repositoryId)) ||
    !(await getComlogProject(user.id, repositoryId))?.enabled
  ) {
    notFound();
  }

  return (
    <StudioWorkspace
      draft={null}
      newDraftKind="comlog"
      allowedModels={getAllowedModels(user.role)}
      recommendPreset={await getRecommendPreset(user.id, repositoryId)}
    />
  );
}
