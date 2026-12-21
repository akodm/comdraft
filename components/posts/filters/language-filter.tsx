import { Trans, useLingui } from '@lingui/react/macro';
import PostFilterGroup from '@/components/posts/filters/post-filter-group';
import LocalizedLink from '@/components/shared/localized-link';
import { LOCALE_LABELS, LOCALES, type Locale } from '@/lib/i18n/config';
import {
  getPostListHref,
  getPostListLanguage,
  selectPostListLanguage,
  type PostListFilters,
} from '@/lib/posts/post-list';

interface LanguageFilterProps {
  filters: PostListFilters;
  // 화면 언어 (따로 고르지 않았을 때 선택된 언어)
  locale: Locale;
}

interface LanguageOptionProps {
  href: string;
  isSelected: boolean;
  children: string;
}

const LanguageOption = ({
  href,
  isSelected,
  children,
}: LanguageOptionProps) => (
  <li>
    <LocalizedLink
      href={href}
      aria-current={isSelected ? 'true' : undefined}
      className={`flex h-10 items-center gap-2.5 rounded px-2 text-[15px] leading-[1.2] ${
        isSelected
          ? 'font-medium text-ink'
          : 'text-ink-muted hover:bg-surface hover:text-ink'
      }`}
    >
      {/* 라디오 모양 표시 (선택 상태는 aria-current 로 전달) */}
      <span
        aria-hidden="true"
        className={`flex size-4.5 shrink-0 items-center justify-center rounded-full border ${
          isSelected ? 'border-brand' : 'border-ink-subtle'
        }`}
      >
        {isSelected && <span className="size-2.5 rounded-full bg-brand" />}
      </span>
      {children}
    </LocalizedLink>
  </li>
);

/**
 * 게시글 언어 필터 (서비스가 제공하는 언어 중 하나, 기본은 화면 언어)
 * - 그 언어 본문(원문 또는 번역)이 있는 글로 거름
 * - 화면 언어를 고르면 언어 파라미터 없는 주소, 다른 언어는 ?language= 로
 * - 고르면 다른 필터는 유지한 채 1쪽으로 이동
 * - 언어 이름은 번역하지 않고 각 언어의 자기 이름으로 표시
 */
const LanguageFilter = ({ filters, locale }: LanguageFilterProps) => {
  const { t } = useLingui();
  const selected = getPostListLanguage(filters, locale);

  return (
    <PostFilterGroup legend={<Trans>언어</Trans>}>
      <ul aria-label={t`게시글 언어`} className="flex flex-col gap-0.5">
        {LOCALES.map((language) => (
          <LanguageOption
            key={language}
            href={getPostListHref(
              1,
              selectPostListLanguage(filters, language, locale),
            )}
            isSelected={selected === language}
          >
            {LOCALE_LABELS[language]}
          </LanguageOption>
        ))}
      </ul>
    </PostFilterGroup>
  );
};

export default LanguageFilter;
