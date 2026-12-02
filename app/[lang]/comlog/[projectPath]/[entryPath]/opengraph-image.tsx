import {
  parseComlogEntryParam,
  parseComlogProjectParam,
} from '@/lib/comlog/paths';
import { getComlogEntryPage } from '@/lib/comlog/queries';
import { OG_IMAGE_SIZE, renderPostOgImage } from '@/lib/seo/og-image';

// 회차 오픈그래프 이미지 (게시글과 같은 생성기: 제목, 기술 태그, 작성자)
export const alt = 'comdraft';
export const size = OG_IMAGE_SIZE;
export const contentType = 'image/png';

export default async function Image({
  params,
}: {
  params: Promise<{ lang: string; projectPath: string; entryPath: string }>;
}) {
  const { projectPath, entryPath } = await params;
  const project = parseComlogProjectParam(projectPath);
  const entry = parseComlogEntryParam(entryPath);
  // 이미지 응답은 CDN 이 공유해 캐시하므로 보는 사람과 무관하게 비로그인 기준으로 판단 (비공개·꺼짐·밴이면 404)
  const page =
    project && entry
      ? await getComlogEntryPage(project.id, entry.id, null)
      : null;

  if (!page) return new Response(null, { status: 404 });

  return renderPostOgImage({
    title: page.entry.title,
    tags: page.entry.tags,
    authorName: page.entry.author.name,
  });
}
