import 'server-only';
import type { AutoDraftRepo } from '@/lib/auto-draft/github';
import type { RepoSnapshot } from '@/lib/comlog/initial-project';
import { getInstallationOctokit } from '@/lib/github/app';

/**
 * comlog 용 GitHub 저장소 조회 (설치 토큰 사용)
 * - 프로젝트 초기값과 공개 여부 갱신에만 쓰고 코드 내용은 읽지 않음
 */

export { buildInitialProject } from '@/lib/comlog/initial-project';
export type { RepoSnapshot } from '@/lib/comlog/initial-project';

export async function fetchRepoSnapshot(
  repo: AutoDraftRepo,
): Promise<RepoSnapshot> {
  const octokit = await getInstallationOctokit(repo.installationId);
  const params = { owner: repo.owner, repo: repo.name };
  const [info, languages] = await Promise.all([
    octokit.request('GET /repos/{owner}/{repo}', params),
    octokit.request('GET /repos/{owner}/{repo}/languages', params),
  ]);

  return {
    name: info.data.name,
    description: info.data.description,
    homepage: info.data.homepage ?? null,
    isPrivate: info.data.private,
    languages: languages.data,
  };
}

// 저장소 공개 여부만 (언어 목록까지 읽는 fetchRepoSnapshot 보다 GitHub 호출이 하나 적음)
export async function fetchRepoPrivacy(repo: AutoDraftRepo): Promise<boolean> {
  const octokit = await getInstallationOctokit(repo.installationId);
  const { data } = await octokit.request('GET /repos/{owner}/{repo}', {
    owner: repo.owner,
    repo: repo.name,
  });

  return data.private;
}
