// 게시글 언어별 본문 고르기와 언어별 주소 (DB, server-only 를 import 하지 않아 단위 테스트 가능)

import type { PostTranslationOrigin } from '@/lib/db/schema/post';
import { localizePath, type Locale } from '@/lib/i18n/config';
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
