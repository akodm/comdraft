import type { MetadataRoute } from 'next';
import { listComlogSitemapEntries } from '@/lib/comlog/queries';
import { getSiteOrigin } from '@/lib/posts/metadata';
import { listPublicPostPaths } from '@/lib/posts/queries';
import {
  buildComlogSitemapEntries,
  buildSitemapEntries,
} from '@/lib/seo/sitemap';

// 캐시해 둔 사이트맵을 한 시간마다 다시 만듦
// - 번역본은 게시 뒤 번역 함수가 따로 끝내므로, 그때 바로 다시 만들 곳이 없어 시간으로 맞춤
// - 운영(Vercel)에서 게시 때 부르는 lib/seo/revalidate-sitemap 이 캐시를 비우지 못한 일이 있어
//   (2026-12-15: 다시 게시한 글의 수정 시각이 그대로) 즉시 갱신에만 기대지 않음
// - 다시 만들 때 공개 글 목록 조회 한 번 (요청이 있을 때만)
export const revalidate = 3600;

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
