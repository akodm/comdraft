// 게시글 언어별 본문 고르기와 언어별 주소 (DB, server-only 를 import 하지 않아 단위 테스트 가능)

import type { PostTranslationOrigin } from '@/lib/db/schema/post';
import { LOCALES, localizePath, type Locale } from '@/lib/i18n/config';
import { getEncodedPostPath } from '@/lib/posts/post-path';

/** 게시글이 본문을 가진 언어와 그 언어의 slug (hreflang, 사이트맵용) */
export interface PostLanguage {
  locale: Locale;
  slug: string;
}

/**
 * 보여 줄 언어 행 고르기: 원하는 언어 행, 없으면 원문 행, 원문 행도 없으면 null
 * @example pickTranslation([ko원문, en번역], 'en') // en번역
 * @example pickTranslation([ko원문], 'en') // ko원문
 */
export const pickTranslation = <
  T extends { locale: Locale; origin: PostTranslationOrigin },
>(
  rows: T[],
  preferred: Locale,
): T | null =>
  rows.find((row) => row.locale === preferred) ??
  rows.find((row) => row.origin === 'original') ??
  null;

/** 언어 행의 절대 주소 (slug 퍼센트 인코딩) */
export const getPostLanguageUrl = (
  origin: string,
  id: string,
  language: PostLanguage,
) =>
  `${origin}${localizePath(language.locale, getEncodedPostPath({ id, slug: language.slug }))}`;

/**
 * 게시글의 언어별 주소 (hreflang). 언어가 하나뿐이면 undefined
 * - x-default 는 원문 언어 주소 (원문 행이 목록에 없으면 첫 언어)
 * - 노출 조건(임시 조치, 일부 공개)은 부르는 쪽(메타데이터·사이트맵)에서 먼저 거름
 */
export const buildPostLanguageUrls = (
  origin: string,
  id: string,
  languages: PostLanguage[],
  sourceLocale: Locale,
): Record<string, string> | undefined => {
  if (languages.length < 2) {
    return undefined;
  }

  const urls = Object.fromEntries(
    languages.map((language) => [
      language.locale,
      getPostLanguageUrl(origin, id, language),
    ]),
  );

  return {
    ...urls,
    'x-default': urls[sourceLocale] ?? urls[languages[0].locale],
  };
};

/** 언어 목록을 서비스 언어 순서(LOCALES)로 (hreflang·사이트맵 줄 순서를 고정) */
export const sortPostLanguages = <T extends PostLanguage>(
  languages: T[],
): T[] =>
  [...languages].sort(
    (a, b) => LOCALES.indexOf(a.locale) - LOCALES.indexOf(b.locale),
  );

/** 사이트맵의 언어 하나: 그 언어 본문 행의 수정 시각 (원문은 게시, 번역본은 번역이 끝난 때) */
export interface DatedPostLanguage extends PostLanguage {
  updatedAt: Date;
}

/** 글 하나와 본문이 있는 언어들 (사이트맵 항목) */
export interface PostWithLanguages {
  id: string;
  // 원문 언어 (번역본이 있을 때 x-default)
  sourceLocale: Locale;
  languages: DatedPostLanguage[];
}

type PostLanguageRow = Omit<PostWithLanguages, 'languages'> & DatedPostLanguage;

/**
 * 게시글·언어 행 조인 결과를 글마다 한 항목으로 (사이트맵용)
 * - 글 순서는 처음 나온 순서 (조회가 최신순으로 정렬해 줌), 언어는 서비스 언어 순서
 */
export const groupPostLanguages = (
  rows: PostLanguageRow[],
): PostWithLanguages[] => {
  const posts = new Map<string, PostWithLanguages>();

  for (const { id, sourceLocale, locale, slug, updatedAt } of rows) {
    const entry = posts.get(id) ?? { id, sourceLocale, languages: [] };

    entry.languages.push({ locale, slug, updatedAt });
    posts.set(id, entry);
  }

  return [...posts.values()].map((entry) => ({
    ...entry,
    languages: sortPostLanguages(entry.languages),
  }));
};
