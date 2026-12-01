import { parseComlogProjectParam } from '@/lib/comlog/paths';
import { getViewableComlogProject } from '@/lib/comlog/queries';
import { renderPostOgImage } from '@/lib/seo/og-image';
import { reportError } from '@/lib/observability/report-error';

// 프로젝트 오픈그래프 이미지: 대표 이미지가 있으면 그 이미지, 없으면 이름·기술 스택·작성자로 만든 이미지
// - 대표 이미지(WebP)와 만든 이미지(PNG)의 형식·크기가 달라 contentType·size 는 정하지 않음
export const alt = 'comdraft';

// 대표 이미지도 만든 이미지와 같은 시간만 재사용 (바꾼 대표 이미지 반영은 길어야 1시간)
const COVER_CACHE_CONTROL = 'public, max-age=3600, s-maxage=3600';

const notFoundResponse = () => new Response(null, { status: 404 });

// 공개 버킷의 대표 이미지를 그대로 내려줌 (못 받으면 null → 만든 이미지로 대신)
const fetchCover = async (
  url: string,
  projectId: string,
): Promise<Response | null> => {
  try {
    const response = await fetch(url);

    if (!response.ok || !response.body) return null;

    return new Response(response.body, {
      headers: {
        'Content-Type': response.headers.get('Content-Type') ?? 'image/webp',
        'Cache-Control': COVER_CACHE_CONTROL,
      },
    });
  } catch (error) {
    reportError(error, 'comlog.og-cover', { projectId });
    return null;
  }
};

export default async function Image({
  params,
}: {
  params: Promise<{ lang: string; projectPath: string }>;
}) {
  const parsed = parseComlogProjectParam((await params).projectPath);
  // 이미지 응답은 CDN 이 공유해 캐시하므로 보는 사람과 무관하게 비로그인 기준으로 판단 (비공개·꺼짐·밴이면 404)
  const project = parsed
    ? await getViewableComlogProject(parsed.id, null)
    : null;

  if (!project) return notFoundResponse();

  const cover = project.coverUrl
    ? await fetchCover(project.coverUrl, project.id)
    : null;

  return (
    cover ??
    renderPostOgImage({
      title: project.name,
      tags: project.techStack,
      authorName: project.author.name,
    })
  );
}
