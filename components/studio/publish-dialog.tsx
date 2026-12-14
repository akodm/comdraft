'use client';

import { useState } from 'react';
import { msg } from '@lingui/core/macro';
import type { MessageDescriptor } from '@lingui/core';
import { Plural, Trans, useLingui } from '@lingui/react/macro';
import DialogFrame from '@/components/shared/dialog-frame';
import PublishAuthorFields from '@/components/studio/publish-author-fields';
import {
  getVisibilityChoices,
  getVisibilityNotice,
} from '@/components/studio/publish-state';
import {
  BRAND_BUTTON_CLASS,
  OUTLINE_BUTTON_CLASS,
} from '@/components/studio/studio-styles';
import type { ComlogVisibility } from '@/lib/comlog/rules';
import type { PostVisibility } from '@/lib/db/schema';
import {
  getNicknameProblem,
  normalizeAuthorNickname,
  toAuthorDisplayDraft,
  type AuthorDisplaySettings,
} from '@/lib/posts/author-display';
import type { DraftKind } from '@/lib/studio/options';
import { LOCALE_LABELS, LOCALES, type Locale } from '@/lib/i18n/config';
import type { PublishAuthor, PublishTranslation } from '@/lib/studio/queries';
import { targetLocalesFor } from '@/lib/translation/rules';

// 게시 창에서 고른 글 언어와 번역 요청
export interface PublishLanguage {
  locale: Locale;
  translate: boolean;
}

// 게시 창 안에 보이는 실패 사유 (서버 응답과 요청 실패)
export type PublishFailure =
  | 'no_title'
  | 'locked'
  | 'invalid'
  | 'not_found'
  // comlog 프로젝트가 꺼졌거나 없어 회차를 게시할 수 없음
  | 'comlog_disabled'
  // 마무리 저장 뒤에도 올리지 못한 이미지(blob)가 남음
  | 'images'
  | 'error';

const FAILURE_MESSAGES: Record<PublishFailure, MessageDescriptor> = {
  no_title: msg`본문에 제목을 넣어 주세요`,
  locked: msg`AI 작성 중에는 게시할 수 없습니다`,
  invalid: msg`게시할 수 없는 본문입니다. 내용을 확인해주세요.`,
  not_found: msg`초안을 찾을 수 없습니다. 새로고침 후 다시 시도해주세요.`,
  comlog_disabled: msg`comlog 가 꺼져 있어 회차를 게시할 수 없습니다`,
  images: msg`올리지 못한 이미지가 있습니다`,
  error: msg`게시하지 못했습니다. 다시 시도해주세요.`,
};

// 보여 줄 선택지는 초안 종류가 정함 (비공개는 comlog 회차 전용)
const VISIBILITY_OPTIONS: Record<
  PostVisibility,
  { label: MessageDescriptor; description: MessageDescriptor }
> = {
  public: {
    label: msg`공개`,
    description: msg`누구나 목록과 검색에서 글을 찾을 수 있습니다`,
  },
  unlisted: {
    label: msg`일부 공개`,
    description: msg`주소를 아는 사람만 글을 볼 수 있습니다`,
  },
  private: {
    label: msg`비공개`,
    description: msg`나만 볼 수 있습니다`,
  },
};

// 프로젝트가 회차보다 좁을 때 보이는 안내 (설계 §9)
const NOTICE_MESSAGES = {
  project_unlisted: msg`프로젝트가 일부 공개라 목록·검색에는 나오지 않아요`,
  project_private: msg`프로젝트가 비공개라 나만 볼 수 있어요`,
} satisfies Record<'project_unlisted' | 'project_private', MessageDescriptor>;

interface PublishDialogProps {
  // 초안 종류 (공개 범위 선택지가 달라짐)
  kind: DraftKind;
  // comlog 회차일 때 프로젝트의 공개 범위 (일반 글은 null)
  projectVisibility: ComlogVisibility | null;
  // 다시 게시인지 (제목과 안내 문구가 달라짐)
  isRepublish: boolean;
  // 처음 선택돼 있을 공개 범위 (다시 게시면 현재 값)
  initialVisibility: PostVisibility;
  // 작성자 표시 미리보기용 GitHub 정보와 처음 선택돼 있을 설정
  author: PublishAuthor;
  // 비공개 저장소의 초안이면 코드가 공개된다는 경고를 보임
  isPrivateRepository: boolean;
  // 글 언어(원문 언어)와 번역 요청: 처음 선택돼 있을 언어, 번역 기능·기본값·기존 번역본
  initialLocale: Locale;
  translation: PublishTranslation;
  // 본문에 남은 빈칸 노드 수 (채웠든 아니든 하나라도 있으면 게시할 수 없음)
  blankCount: number;
  // 본문에 제목이 없어 게시할 수 없음
  hasNoTitle: boolean;
  failure: PublishFailure | null;
  isPending: boolean;
  onSubmit: (
    visibility: PostVisibility,
    authorDisplay: AuthorDisplaySettings,
    language: PublishLanguage,
  ) => void;
  onClose: () => void;
}

/**
 * 게시 확인 창: 공개 범위·작성자 표시 선택, 비공개 저장소 경고, 게시할 수 없는 사유 표시
 * - 열 때마다 새로 마운트되어 선택이 초기화됨
 */
const PublishDialog = ({
  kind,
  projectVisibility,
  isRepublish,
  initialVisibility,
  author,
  isPrivateRepository,
  initialLocale,
  translation,
  blankCount,
  hasNoTitle,
  failure,
  isPending,
  onSubmit,
  onClose,
}: PublishDialogProps) => {
  const { t, i18n } = useLingui();
  const [visibility, setVisibility] = useState(initialVisibility);
  const [locale, setLocale] = useState(initialLocale);
  const [translate, setTranslate] = useState(
    translation.enabled && translation.requested && !isRepublish,
  );
  const targetLabels = targetLocalesFor(locale)
    .map((target) => LOCALE_LABELS[target])
    .join(', ');
  const [authorDraft, setAuthorDraft] = useState(() =>
    toAuthorDisplayDraft(author.initial),
  );
  const choices = getVisibilityChoices(kind);
  const notice = getVisibilityNotice(projectVisibility, visibility);
  const hasBlanks = blankCount > 0;
  const hasNicknameProblem = getNicknameProblem(authorDraft) !== null;
  const cannotSubmit = hasBlanks || hasNoTitle || hasNicknameProblem;
  const reason: PublishFailure | null =
    failure ?? (!hasBlanks && hasNoTitle ? 'no_title' : null);

  return (
    <DialogFrame
      title={isRepublish ? t`다시 게시` : t`게시하기`}
      onClose={onClose}
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();

          if (!isPending && !cannotSubmit) {
            onSubmit(
              visibility,
              {
                mode: authorDraft.mode,
                nickname:
                  authorDraft.mode === 'nickname'
                    ? normalizeAuthorNickname(authorDraft.nickname)
                    : null,
                showProfile: authorDraft.showProfile,
              },
              { locale, translate: translation.enabled && translate },
            );
          }
        }}
        className="flex flex-col gap-6"
      >
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-[12px] leading-[normal] font-medium text-ink">
            <Trans>공개 범위</Trans>
          </legend>
          {choices.map((value) => (
            // 라벨 문구가 번역 함수 호출 결과라 린트가 접근 가능한 이름을 찾지 못함
            // eslint-disable-next-line jsx-a11y/label-has-associated-control
            <label
              key={value}
              className={`flex cursor-pointer items-start gap-2.5 rounded border p-3 ${
                visibility === value ? 'border-brand bg-surface' : 'border-line'
              }`}
            >
              <input
                type="radio"
                name="visibility"
                value={value}
                checked={visibility === value}
                onChange={() => setVisibility(value)}
                className="mt-0.5 accent-brand"
              />
              <span className="flex flex-col gap-1">
                <span className="text-[13px] leading-[normal] font-medium text-ink">
                  {i18n._(VISIBILITY_OPTIONS[value].label)}
                </span>
                <span className="text-[12px] leading-[1.6] break-keep text-ink-faint">
                  {i18n._(VISIBILITY_OPTIONS[value].description)}
                </span>
              </span>
            </label>
          ))}
          {notice && (
            <p className="text-[12px] leading-[1.6] break-keep text-ink-faint">
              {i18n._(NOTICE_MESSAGES[notice])}
            </p>
          )}
        </fieldset>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-[12px] leading-[normal] font-medium text-ink">
            <Trans>글 언어</Trans>
          </legend>
          <div className="flex gap-2">
            {LOCALES.map((value) => (
              <label
                key={value}
                className={`flex cursor-pointer items-center gap-2 rounded border px-3 py-2 text-[13px] leading-[normal] text-ink ${
                  locale === value ? 'border-brand bg-surface' : 'border-line'
                }`}
              >
                <input
                  type="radio"
                  name="locale"
                  value={value}
                  checked={locale === value}
                  onChange={() => setLocale(value)}
                  className="accent-brand"
                />
                {LOCALE_LABELS[value]}
              </label>
            ))}
          </div>
          {translation.enabled && (
            // 라벨 문구가 Trans 매크로라 린트가 접근 가능한 이름을 찾지 못함
            // eslint-disable-next-line jsx-a11y/label-has-associated-control
            <label className="mt-1 flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={translate}
                onChange={(event) => setTranslate(event.target.checked)}
                className="mt-0.5 accent-brand"
              />
              <span className="flex flex-col gap-1">
                <span className="text-[13px] leading-[normal] font-medium text-ink">
                  <Trans>번역본도 함께 게시 ({targetLabels})</Trans>
                </span>
                <span className="text-[12px] leading-[1.6] break-keep text-ink-faint">
                  <Trans>
                    AI 가 코드는 그대로 두고 글만 번역해, 잠시 뒤 같은 공개
                    범위로 공개합니다
                  </Trans>
                </span>
              </span>
            </label>
          )}
          {translation.enabled &&
            isRepublish &&
            translation.hasTranslation &&
            !translate && (
              <p className="text-[12px] leading-[1.6] break-keep text-ink-faint">
                <Trans>기존 번역본은 이전 원문 기준으로 그대로 남습니다</Trans>
              </p>
            )}
        </fieldset>
        <PublishAuthorFields
          identity={author.identity}
          value={authorDraft}
          onChange={setAuthorDraft}
        />
        {isPrivateRepository && (
          <p className="text-[12px] leading-[1.6] break-keep text-danger">
            <Trans>비공개 저장소의 코드가 본문에 그대로 공개됩니다</Trans>
          </p>
        )}
        {hasBlanks && (
          <p
            role="alert"
            className="text-[12px] leading-[1.6] break-keep text-danger"
          >
            <Plural
              value={blankCount}
              other="빈칸 #개를 채우고 완료를 눌러야 게시할 수 있습니다"
            />
          </p>
        )}
        {!hasBlanks && reason && (
          <p
            role="alert"
            className="text-[12px] leading-[1.6] break-keep text-danger"
          >
            {i18n._(FAILURE_MESSAGES[reason])}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className={`h-8.5 text-[12px] leading-[normal] font-medium ${OUTLINE_BUTTON_CLASS}`}
          >
            <Trans>취소</Trans>
          </button>
          <button
            type="submit"
            disabled={isPending || cannotSubmit}
            aria-busy={isPending}
            className={`h-8.5 disabled:border-disabled disabled:bg-disabled disabled:text-ink-subtle disabled:opacity-100 ${BRAND_BUTTON_CLASS}`}
          >
            {isRepublish ? <Trans>다시 게시</Trans> : <Trans>게시하기</Trans>}
          </button>
        </div>
      </form>
    </DialogFrame>
  );
};

export default PublishDialog;
