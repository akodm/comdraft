import type { Metadata } from 'next';
import {
  getEncodedComlogEntryPath,
  getEncodedComlogProjectPath,
} from '@/lib/comlog/paths';
import type { ComlogEntryPage, ComlogProjectPage } from '@/lib/comlog/queries';
import { localizePath, type Locale } from '@/lib/i18n/config';
import { buildWebsiteOpenGraph } from '@/lib/seo/open-graph';
import { OG_LOCALES, SITE_NAME } from '@/lib/seo/site';
import { buildLocalizedAlternates } from '@/lib/seo/urls';

// 검색 결과 설명으로 쓸 소개 앞부분 길이
const DESCRIPTION_MAX = 160;

// 검색에 노출하지 않는 화면 (일부 공개·작성자만 보는 비공개)
const NOINDEX = { robots: { index: false } } as const;

/** 소개 본문을 한 줄 설명으로 (줄바꿈·연속 공백을 하나로, 앞부분만) */
export const toProjectDescription = (intro: string): string =>
  Array.from(intro.replace(/\s+/g, ' ').trim())
    .slice(0, DESCRIPTION_MAX)
    .join('');

/**
 * 프로젝트 페이지 메타데이터
 * - 소개에는 게시 언어가 없으므로 언어별 대표 주소와 hreflang (목록·고정 페이지와 같음)
 * - 소개가 비어 있으면 fallbackDescription
 * - 검색 노출 대상이 아니면(일부 공개·비공개) noindex
 */
export const buildComlogProjectMetadata = (
  { project, isIndexable }: ComlogProjectPage,
  origin: string,
  locale: Locale,
  fallbackDescription: string,
): Metadata => {
  const description =
    toProjectDescription(project.intro) || fallbackDescription;
  const alternates = buildLocalizedAlternates(
    origin,
    getEncodedComlogProjectPath(project),
    locale,
  );

  return {
    title: project.name,
    description,
    ...(project.techStack.length > 0 ? { keywords: project.techStack } : {}),
    alternates,
    openGraph: buildWebsiteOpenGraph({
      locale,
      title: project.name,
      description,
      url: alternates.canonical,
    }),
    twitter: { card: 'summary_large_image', title: project.name, description },
    ...(isIndexable ? {} : NOINDEX),
  };
};

/**
 * 회차 상세 메타데이터 (게시글 상세와 같은 모양, 대표 주소는 게시할 때의 언어 기준)
 * - 검색 노출 대상이 아니면(실효 일부 공개·비공개) noindex
 */
export const buildComlogEntryMetadata = (
  { project, entry, isIndexable }: ComlogEntryPage,
  origin: string,
): Metadata => {
  const url = `${origin}${localizePath(entry.locale, getEncodedComlogEntryPath(project, entry))}`;

  return {
    title: entry.title,
    description: entry.excerpt,
    ...(entry.tags.length > 0 ? { keywords: entry.tags } : {}),
    alternates: { canonical: url },
    openGraph: {
      type: 'article',
      siteName: SITE_NAME,
      locale: OG_LOCALES[entry.locale],
      title: entry.title,
      description: entry.excerpt,
      url,
      publishedTime: entry.publishedAt.toISOString(),
      modifiedTime: entry.updatedAt.toISOString(),
      authors: [entry.author.name],
      tags: entry.tags,
    },
    twitter: {
      card: 'summary_large_image',
      title: entry.title,
      description: entry.excerpt,
    },
    ...(isIndexable ? {} : NOINDEX),
  };
};
