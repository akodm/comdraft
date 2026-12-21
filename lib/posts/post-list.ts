// 게시글 목록 쪽 번호·필터 계산 (서버/클라이언트 어디서든 테스트할 수 있도록 server-only, DB, Lingui 를 import 하지 않는다)

import { isLocale, type Locale } from '@/lib/i18n/config';

// 한 쪽에 보여 주는 게시글 수
export const POST_LIST_PAGE_SIZE = 30;

// 주소로 받을 수 있는 가장 큰 쪽 (DB offset 이 bigint 범위·지수 표기로 넘어가지 않게, 실제 글 수보다 충분히 큼)
export const MAX_PAGE = 1_000_000_000;

const PAGE_PATTERN = /^[1-9]\d*$/;

/**
 * 주소의 page 값을 쪽 번호로 (양의 정수가 아니면 1쪽, 여러 번 오면 첫 값 기준, MAX_PAGE 를 넘으면 MAX_PAGE)
 * @example parsePageParam('3') // 3
 * @example parsePageParam('abc') // 1
 */
export const parsePageParam = (
  value: string | string[] | undefined,
): number => {
  const first = Array.isArray(value) ? value[0] : value;

  if (first === undefined || !PAGE_PATTERN.test(first)) {
    return 1;
  }

  // 너무 큰 값은 최대 쪽으로 (마지막 쪽보다 커서 404)
  return Math.min(Number(first), MAX_PAGE);
};

/**
 * 페이지네이션에 보여 줄 번호 (첫·마지막 쪽, 현재 쪽 앞뒤 siblings 개, 건너뛰는 구간은 'gap')
 * - 건너뛰는 쪽이 하나뿐이면 'gap' 대신 그 번호를 보여 줌
 * - 1쪽뿐이면 빈 배열
 * @example getPaginationItems(10, 20, 2) // [1, 'gap', 8, 9, 10, 11, 12, 'gap', 20]
 */
export const getPaginationItems = (
  current: number,
  totalPages: number,
  siblings: number,
): Array<number | 'gap'> => {
  if (totalPages <= 1) {
    return [];
  }

  const pages = new Set([1, totalPages]);

  for (let page = current - siblings; page <= current + siblings; page += 1) {
    if (page >= 1 && page <= totalPages) {
      pages.add(page);
    }
  }

  const items: Array<number | 'gap'> = [];
  let previous = 0;

  for (const page of [...pages].sort((a, b) => a - b)) {
    if (page - previous === 2) {
      items.push(previous + 1);
    } else if (page - previous > 2) {
      items.push('gap');
    }

    items.push(page);
    previous = page;
  }

  return items;
};

/**
 * 게시글 목록 필터 (주소의 검색 파라미터로 표현, 값이 null 이면 걸지 않음)
 * - 필터를 늘릴 때는 여기에 항목을 더하고 parsePostListFilters·getPostListHref 에 파라미터를 추가
 */
export interface PostListFilters {
  // 화면 언어 대신 고른 언어 (그 언어의 post_translation 행이 있는 글), null 이면 화면 언어
  language: Locale | null;
}

// 따로 고른 필터가 없는 상태 (기본값: 화면 언어 글)
export const EMPTY_POST_LIST_FILTERS: PostListFilters = { language: null };

// 언어 필터 검색 파라미터 이름 (화면 언어인 경로의 [lang] 과 구분)
export const LANGUAGE_PARAM = 'language';

type SearchParamValue = string | string[] | undefined;

/**
 * 주소의 검색 파라미터를 목록 필터로 (여러 번 오면 첫 값 기준)
 * - 지원하지 않는 값이나 화면 언어와 같은 언어는 고르지 않은 것으로 (기본이 화면 언어라 주소를 하나로)
 * @example parsePostListFilters({ language: 'en' }, 'ko') // { language: 'en' }
 * @example parsePostListFilters({ language: 'ko' }, 'ko') // { language: null }
 * @example parsePostListFilters({ language: 'fr' }, 'ko') // { language: null }
 */
export const parsePostListFilters = (
  searchParams: Record<string, SearchParamValue>,
  locale: Locale,
): PostListFilters => {
  const value = searchParams[LANGUAGE_PARAM];
  const language = Array.isArray(value) ? value[0] : value;

  return {
    language: isLocale(language) && language !== locale ? language : null,
  };
};

/**
 * 목록에 보여 줄 글의 언어 (고른 언어, 없으면 화면 언어)
 * @example getPostListLanguage({ language: null }, 'ko') // 'ko'
 */
export const getPostListLanguage = (
  filters: PostListFilters,
  locale: Locale,
): Locale => filters.language ?? locale;

/**
 * 언어를 고른 필터 (화면 언어를 고르면 파라미터 없는 기본 상태로)
 * @example selectPostListLanguage({ language: null }, 'en', 'ko') // { language: 'en' }
 * @example selectPostListLanguage({ language: 'en' }, 'ko', 'ko') // { language: null }
 */
export const selectPostListLanguage = (
  filters: PostListFilters,
  language: Locale,
  locale: Locale,
): PostListFilters => ({
  ...filters,
  language: language === locale ? null : language,
});

/** 기본(화면 언어)과 다른 필터가 걸렸는지 (검색 노출, 모바일 필터 표시 판단용) */
export const hasActivePostListFilters = (filters: PostListFilters) =>
  filters.language !== null;

/**
 * 목록 쪽 주소 (걸린 필터를 유지, 1쪽은 page 쿼리 없이)
 * @example getPostListHref(4) // '/posts?page=4'
 * @example getPostListHref(2, { language: 'en' }) // '/posts?language=en&page=2'
 */
export const getPostListHref = (
  page: number,
  filters: PostListFilters = EMPTY_POST_LIST_FILTERS,
) => {
  const params = new URLSearchParams();

  if (filters.language) {
    params.set(LANGUAGE_PARAM, filters.language);
  }

  if (page > 1) {
    params.set('page', String(page));
  }

  const query = params.toString();

  return query ? `/posts?${query}` : '/posts';
};
