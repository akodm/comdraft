import type { MetadataRoute } from 'next';
import { LOCALES, localizePath, type Locale } from '@/lib/i18n/config';
import {
  COMLOG_PATH,
  getEncodedComlogEntryPath,
  getEncodedComlogProjectPath,
} from '@/lib/comlog/paths';
import { getEncodedPostPath } from '@/lib/posts/post-path';

// 사이트맵에 언어별로 넣는 고정 페이지 (메인, 게시글 목록, 개인정보처리방침, 이용약관)
const LOCALIZED_PAGES = ['/', '/posts', '/privacy', '/terms'] as const;

export interface SitemapPost {
  id: string;
  slug: string;
  locale: Locale;
  updatedAt: Date;
}

// 언어마다 한 줄씩, 서로를 hreflang 으로 가리키는 항목 (언어와 무관하게 같은 내용인 페이지)
const localizedEntries = (
  origin: string,
  path: string,
  lastModified?: Date,
): MetadataRoute.Sitemap => {
  const languages = Object.fromEntries(
    LOCALES.map((locale) => [locale, `${origin}${localizePath(locale, path)}`]),
  );

  return LOCALES.map((locale) => ({
    url: languages[locale],
    ...(lastModified ? { lastModified } : {}),
    alternates: { languages },
  }));
};

/**
 * 사이트맵 항목
 * - 메인·목록: 언어마다 한 줄씩, 서로를 hreflang 으로 가리킴
 * - 공개 글: 게시할 때의 언어 대표 주소(slug 퍼센트 인코딩), 다시 게시하면 바뀌는 수정 시각
 */
export const buildSitemapEntries = (
  origin: string,
  posts: SitemapPost[],
): MetadataRoute.Sitemap => {
  const pages = LOCALIZED_PAGES.flatMap((path) =>
    localizedEntries(origin, path),
  );

  const postEntries = posts.map((post) => ({
    url: `${origin}${localizePath(post.locale, getEncodedPostPath(post))}`,
    lastModified: post.updatedAt,
    changeFrequency: 'monthly' as const,
  }));

  return [...pages, ...postEntries];
};

export interface SitemapComlog {
  projects: Array<{ id: string; slug: string; updatedAt: Date }>;
  entries: Array<{
    project: { id: string; slug: string };
    id: string;
    slug: string;
    locale: Locale;
    updatedAt: Date;
  }>;
}

/**
 * comlog 사이트맵 항목 (게시글 항목과 따로 만들어 게시글 사이트맵 규칙을 건드리지 않음)
 * - 목록·프로젝트 페이지: 언어마다 한 줄씩 (프로젝트 소개에는 게시 언어가 없음)
 * - 회차: 게시할 때의 언어 대표 주소, 다시 게시하면 바뀌는 수정 시각
 */
export const buildComlogSitemapEntries = (
  origin: string,
  { projects, entries }: SitemapComlog,
): MetadataRoute.Sitemap => [
  ...localizedEntries(origin, COMLOG_PATH),
  ...projects.flatMap((project) =>
    localizedEntries(
      origin,
      getEncodedComlogProjectPath(project),
      project.updatedAt,
    ),
  ),
  ...entries.map((entry) => ({
    url: `${origin}${localizePath(entry.locale, getEncodedComlogEntryPath(entry.project, entry))}`,
    lastModified: entry.updatedAt,
    changeFrequency: 'monthly' as const,
  })),
];
