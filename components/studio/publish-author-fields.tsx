'use client';

import { useId } from 'react';
import Image from 'next/image';
import { Trans, useLingui } from '@lingui/react/macro';
import type { AuthorDisplayMode } from '@/lib/db/schema';
import {
  AUTHOR_NICKNAME_MAX_LENGTH,
  getNicknameProblem,
  normalizeAuthorNickname,
  resolvePostAuthor,
  type AuthorDisplayDraft,
  type AuthorIdentity,
} from '@/lib/posts/author-display';

interface PublishAuthorFieldsProps {
  identity: AuthorIdentity;
  value: AuthorDisplayDraft;
  onChange: (value: AuthorDisplayDraft) => void;
}

/**
 * 게시 창의 작성자 표시 선택
 * - GitHub 이름 / GitHub 아이디(있을 때만) / 별명 중 하나 + 프로필 사진·링크 표시 여부
 * - 글에 실제로 보일 모습을 아래에 미리 보여 줌
 */
const PublishAuthorFields = ({
  identity,
  value,
  onChange,
}: PublishAuthorFieldsProps) => {
  const { t } = useLingui();
  const nicknameId = useId();
  const problemId = useId();
  const problem = getNicknameProblem(value);
  const preview = resolvePostAuthor(identity, {
    mode: value.mode,
    nickname: normalizeAuthorNickname(value.nickname),
    showProfile: value.showProfile,
  });
  const options: Array<{
    mode: AuthorDisplayMode;
    label: string;
    hint?: string;
  }> = [
    { mode: 'name', label: t`GitHub 이름`, hint: identity.name },
    ...(identity.githubLogin
      ? [
          {
            mode: 'login' as const,
            label: t`GitHub 아이디`,
            hint: identity.githubLogin,
          },
        ]
      : []),
    { mode: 'nickname', label: t`별명` },
  ];

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-[12px] leading-[normal] font-medium text-ink">
        <Trans>작성자 표시</Trans>
      </legend>
      {options.map((option) => (
        <label
          key={option.mode}
          className="flex min-w-0 cursor-pointer items-center gap-2.5 text-[13px] leading-[normal] text-ink"
        >
          <input
            type="radio"
            name="author-display"
            value={option.mode}
            checked={value.mode === option.mode}
            onChange={() => onChange({ ...value, mode: option.mode })}
            className="accent-brand"
          />
          <span className="shrink-0 font-medium">{option.label}</span>
          {option.hint && (
            <span className="truncate text-[12px] text-ink-faint">
              {option.hint}
            </span>
          )}
        </label>
      ))}
      {value.mode === 'nickname' && (
        <div className="flex flex-col gap-1.5 pl-6">
          <label htmlFor={nicknameId} className="sr-only">
            <Trans>별명</Trans>
          </label>
          <input
            id={nicknameId}
            type="text"
            value={value.nickname}
            maxLength={AUTHOR_NICKNAME_MAX_LENGTH * 2}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) =>
              onChange({ ...value, nickname: event.target.value })
            }
            placeholder={t`글에 보일 별명 (${AUTHOR_NICKNAME_MAX_LENGTH}자 이내)`}
            aria-invalid={problem === 'invalid'}
            aria-describedby={problem ? problemId : undefined}
            className={`h-9 w-full rounded border bg-white px-3 text-[13px] leading-[normal] text-ink outline-none placeholder:text-ink-subtle ${
              problem === 'invalid'
                ? 'border-danger'
                : 'border-line focus:border-brand'
            }`}
          />
          {problem === 'invalid' && (
            <p
              id={problemId}
              className="text-[12px] leading-[1.6] break-keep text-danger"
            >
              <Trans>
                별명은 {AUTHOR_NICKNAME_MAX_LENGTH}자 이내로, 보이지 않는 문자
                없이 입력해 주세요
              </Trans>
            </p>
          )}
          {problem === 'empty' && (
            <p
              id={problemId}
              className="text-[12px] leading-[1.6] break-keep text-ink-faint"
            >
              <Trans>별명을 입력해야 게시할 수 있습니다</Trans>
            </p>
          )}
        </div>
      )}
      <label className="mt-1 flex cursor-pointer items-center gap-2.5 text-[13px] leading-[normal] text-ink">
        <input
          type="checkbox"
          checked={value.showProfile}
          onChange={(event) =>
            onChange({ ...value, showProfile: event.target.checked })
          }
          className="accent-brand"
        />
        <Trans>GitHub 프로필 사진과 링크 보이기</Trans>
      </label>
      <div className="mt-1 flex flex-col gap-2 rounded border border-line bg-surface p-3">
        <span className="text-[11px] leading-[normal] text-ink-faint">
          <Trans>글에는 이렇게 보여요</Trans>
        </span>
        <span className="flex min-w-0 items-center gap-2.5 text-[13px] leading-[normal]">
          {preview.image && (
            <Image
              src={preview.image}
              alt=""
              width={24}
              height={24}
              className="size-6 rounded-full"
            />
          )}
          <span className="truncate font-medium text-ink">
            {problem ? t`(별명)` : preview.name}
          </span>
        </span>
        <span className="text-[12px] leading-[1.6] break-keep text-ink-faint">
          {preview.profileUrl ? (
            <Trans>이름을 누르면 GitHub 프로필이 열립니다</Trans>
          ) : (
            <Trans>GitHub 프로필로 연결되지 않습니다</Trans>
          )}
        </span>
      </div>
    </fieldset>
  );
};

export default PublishAuthorFields;
