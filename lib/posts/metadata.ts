import type { Metadata } from 'next';
import type { PublishedPost } from '@/lib/posts/queries';
import {
  buildPostLanguageUrls,
  getPostLanguageUrl,
} from '@/lib/posts/translations';
import { OG_LOCALES, SITE_NAME } from '@/lib/seo/site';

/** 절대 주소에 쓸 사이트 origin (끝의 `/` 제거, 설정이 없으면 undefined) */
export const getSiteOrigin = (): string | undefined =>
  process.env.BETTER_AUTH_URL?.replace(/\/+$/, '');

/**
 * 게시글 상세의 메타데이터
 * - 대표 주소는 보여 주는 언어 행의 주소 (번역본이 없는 화면 언어로 열면 원문 언어 주소)
 * - 번역본이 있으면 hreflang 으로 언어별 주소를 묶고 x-default 는 원문 주소
 *   (hreflang 은 이 함수에서만 만들어 임시 조치 검사를 거친 뒤에만 들어감, 일부 공개 글은 noindex 와 함께)
 * - 일부 공개 글은 검색에 노출되지 않도록 noindex
 * - 기술 태그는 키워드와 article:tag 로 (오픈그래프 이미지는 같은 경로의 opengraph-image 가 채움)
 * - 임시 조치된 글은 내용이 새지 않도록 아무 정보도 넣지 않고 검색에서 뺌 (제목은 페이지가 안내 문구로 채움)
 */
export const buildPostMetadata = (
  post: PublishedPost,
  origin: string,
): Metadata => {
  if (post.isBanned) {
    return { robots: { index: false, follow: false } };
  }

  const base = origin.replace(/\/+$/, '');
  const url = getPostLanguageUrl(base, post.id, post);
  const languages = buildPostLanguageUrls(
    base,
    post.id,
    post.languages,
    post.sourceLocale,
  );

  return {
    title: post.title,
    description: post.excerpt,
    ...(post.tags.length > 0 ? { keywords: post.tags } : {}),
    alternates: { canonical: url, ...(languages ? { languages } : {}) },
    openGraph: {
      type: 'article',
      siteName: SITE_NAME,
      locale: OG_LOCALES[post.locale],
      title: post.title,
      description: post.excerpt,
      url,
      publishedTime: post.publishedAt.toISOString(),
      modifiedTime: post.updatedAt.toISOString(),
      authors: [post.author.name],
      tags: post.tags,
    },
    twitter: {
      card: 'summary_large_image',
      title: post.title,
      description: post.excerpt,
    },
    ...(post.visibility === 'unlisted' ? { robots: { index: false } } : {}),
  };
};
