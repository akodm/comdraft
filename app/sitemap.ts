import type { MetadataRoute } from 'next';
import { listComlogSitemapEntries } from '@/lib/comlog/queries';
import { getSiteOrigin } from '@/lib/posts/metadata';
import { listPublicPostPaths } from '@/lib/posts/queries';
import {
  buildComlogSitemapEntries,
  buildSitemapEntries,
} from '@/lib/seo/sitemap';

// 캐시해 둔 사이트맵을 일주일마다 다시 만듦 (안전망)
// - 공개 글 목록이 바뀌면 lib/seo/revalidate-sitemap 이 바로 다시 만들게 하고,
//   일요일 0시(한국 시간) Vercel Schedules(/api/cron/sitemap)도 한 번 더 다시 만듦
export const revalidate = 604800;

/**
 * 사이트맵: 언어별 메인·게시글 목록, 공개 글의 대표 주소 (일부 공개 글은 넣지 않음)
 * - comlog: 목록, 검색 노출 대상 프로젝트 페이지, 목록에 오를 회차 (일부 공개·비공개·꺼짐·밴 제외)
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = getSiteOrigin();

  if (!origin) return [];

  const [posts, comlog] = await Promise.all([
    listPublicPostPaths(),
    listComlogSitemapEntries(),
  ]);

  return [
    ...buildSitemapEntries(origin, posts),
    ...buildComlogSitemapEntries(origin, comlog),
  ];
}
