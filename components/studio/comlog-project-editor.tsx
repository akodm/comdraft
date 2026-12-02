'use client';

import {
  useId,
  useRef,
  useState,
  useTransition,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import Image from 'next/image';
import { msg } from '@lingui/core/macro';
import type { MessageDescriptor } from '@lingui/core';
import { Trans, useLingui } from '@lingui/react/macro';
import { ExternalLink } from 'lucide-react';
import LocalizedAnchor from '@/components/shared/localized-anchor';
import Spinner from '@/components/shared/spinner';
import {
  uploadComlogCoverFile,
  type CoverUploadDeps,
  type CoverUploadOutcome,
} from '@/components/studio/comlog-cover-upload';
import PublishAuthorFields from '@/components/studio/publish-author-fields';
import { useStudio } from '@/components/studio/studio-context';
import StudioMobileNav from '@/components/studio/studio-mobile-nav';
import {
  BRAND_BUTTON_CLASS,
  OUTLINE_BUTTON_CLASS,
  THIN_SCROLL_CLASS,
} from '@/components/studio/studio-styles';
import { useLocalizedRouter } from '@/hooks/use-localized-router';
import { saveComlogProject } from '@/lib/actions/comlog';
import {
  requestComlogCoverUpload,
  uploadComlogCover,
} from '@/lib/actions/images';
import { getComlogProjectPath } from '@/lib/comlog/paths';
import {
  COMLOG_INTRO_MAX_LENGTH,
  COMLOG_MAX_TECH,
  COMLOG_NAME_MAX_LENGTH,
  type ComlogVisibility,
} from '@/lib/comlog/rules';
import type { ComlogProjectStatus } from '@/lib/db/schema/comlog';
import {
  IMAGE_ACCEPTED_MIME_TYPES,
  IMAGE_UPLOAD_BUCKET,
} from '@/lib/images/rules';
import { reportError } from '@/lib/observability/report-error';
import { toAuthorDisplayDraft } from '@/lib/posts/author-display';
import { addTag } from '@/lib/posts/tags';
import type { ComlogEditorData } from '@/lib/studio/comlog-editor';
import {
  toComlogProjectPatch,
  type ComlogFormProblem,
  type ComlogProjectForm,
} from '@/lib/studio/comlog-project-form';
import { getBrowserSupabase } from '@/lib/supabase/browser';

const coverDeps: CoverUploadDeps = {
  request: requestComlogCoverUpload,
  // 브라우저 클라이언트가 없으면(환경 변수 없음) 올리기 실패
  upload: async (path, token, file) => {
    const supabase = getBrowserSupabase();

    if (!supabase) {
      return false;
    }

    const { error } = await supabase.storage
      .from(IMAGE_UPLOAD_BUCKET)
      .uploadToSignedUrl(path, token, file, { contentType: file.type });

    return !error;
  },
  finalize: uploadComlogCover,
};

const FIELD_CLASS =
  'w-full rounded border border-line bg-white px-3 text-[13px] leading-[1.6] text-ink outline-none placeholder:text-ink-subtle focus:border-brand aria-invalid:border-danger';
const LABEL_CLASS = 'text-[12px] leading-[normal] font-medium text-ink';
const HINT_CLASS = 'text-[12px] leading-[1.6] break-keep text-ink-faint';
const NOTICE_CLASS =
  'rounded-md bg-surface px-4 py-3 text-[12px] leading-[1.6] break-keep text-ink-muted';

const STATUS_LABELS: Record<ComlogProjectStatus, MessageDescriptor> = {
  in_progress: msg`진행 중`,
  completed: msg`완료`,
};

const VISIBILITY_OPTIONS: Record<
  ComlogVisibility,
  { label: MessageDescriptor; description: MessageDescriptor }
> = {
  public: {
    label: msg`공개`,
    description: msg`누구나 comlog 목록과 검색에서 프로젝트를 찾을 수 있습니다`,
  },
  unlisted: {
    label: msg`일부 공개`,
    description: msg`주소를 아는 사람만 볼 수 있고 목록·검색에는 나오지 않습니다`,
  },
  private: {
    label: msg`비공개`,
    description: msg`나만 볼 수 있습니다. 회차도 모두 나만 보입니다`,
  },
};

const PROBLEM_MESSAGES: Record<ComlogFormProblem, MessageDescriptor> = {
  name: msg`프로젝트 이름은 1~${COMLOG_NAME_MAX_LENGTH}자로 입력해 주세요.`,
  intro: msg`소개는 ${COMLOG_INTRO_MAX_LENGTH}자까지 쓸 수 있습니다.`,
  demo_url: msg`데모 링크는 http 또는 https 로 시작하는 주소여야 합니다.`,
  nickname: msg`작성자 별명을 확인해 주세요.`,
};

const COVER_MESSAGES: Record<
  Exclude<CoverUploadOutcome['status'], 'ok'> | 'heic' | 'type' | 'too_large',
  MessageDescriptor
> = {
  heic: msg`HEIC 형식은 지원하지 않습니다`,
  type: msg`JPEG, PNG, WebP, GIF, AVIF 이미지만 넣을 수 있습니다`,
  // 올리기 전 용량(5MB)과 서버의 해상도 제한을 함께 안내
  too_large: msg`이미지가 너무 큽니다. 5MB 이하, 너무 크지 않은 해상도로 올려 주세요.`,
  unsupported: msg`올릴 수 없는 이미지입니다.`,
  rate_limited: msg`이미지를 너무 자주 올렸습니다. 잠시 후 다시 시도해 주세요.`,
  not_found: msg`comlog 프로젝트를 찾을 수 없습니다.`,
  failed: msg`이미지를 올리지 못했습니다. 다시 시도해 주세요.`,
};

type SaveNotice = 'saved' | 'invalid' | 'not_found' | 'error' | null;

interface TechStackFieldProps {
  value: string[];
  onChange: (next: string[]) => void;
}

// 기술 스택: 입력 후 엔터나 추가로 넣고, 칩을 눌러 뺌 (저장은 아래 저장 버튼으로 한 번에)
const TechStackField = ({ value, onChange }: TechStackFieldProps) => {
  const { t } = useLingui();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [input, setInput] = useState('');
  const [isFull, setIsFull] = useState(false);
  const max = COMLOG_MAX_TECH;

  const add = () => {
    const result = addTag(value, input, max);

    setIsFull(result.status === 'full');

    if (result.status === 'added') {
      onChange(result.tags);
    }

    if (result.status !== 'full') {
      setInput('');
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // 한글 조합 중 엔터는 조합을 끝내는 키라 추가하지 않음 (폼 제출도 막음)
    if (event.key !== 'Enter') {
      return;
    }

    event.preventDefault();

    if (!event.nativeEvent.isComposing) {
      add();
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={inputId} className={LABEL_CLASS}>
        <Trans>기술 스택</Trans>
      </label>
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {value.map((tag) => (
            <li key={tag}>
              <button
                type="button"
                aria-label={t`기술 ${tag} 빼기`}
                onClick={() => {
                  inputRef.current?.focus();
                  setIsFull(false);
                  onChange(value.filter((item) => item !== tag));
                }}
                className="flex h-7 items-center gap-1.5 border border-line bg-surface px-3 text-[12px] leading-[normal] text-ink-muted transition-colors hover:bg-line/60 active:bg-line"
              >
                {tag}
                <Image
                  src="/images/studio/chip-x.svg"
                  alt=""
                  width={10}
                  height={10}
                />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          value={input}
          placeholder={t`예: next.js`}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={handleKeyDown}
          className={`h-9 max-w-80 min-w-0 ${FIELD_CLASS}`}
        />
        <button
          type="button"
          onClick={add}
          className={`h-9 text-[12px] leading-[normal] font-medium ${OUTLINE_BUTTON_CLASS}`}
        >
          <Trans>추가</Trans>
        </button>
      </div>
      <p className={HINT_CLASS} aria-live="polite">
        {isFull ? (
          <span className="text-danger">
            <Trans>기술 스택은 {max}개까지 넣을 수 있습니다</Trans>
          </span>
        ) : (
          <Trans>
            회차를 게시하면 회차의 기술 태그가 더해집니다. 뺀 기술은 다시
            더해지지 않아요.
          </Trans>
        )}
      </p>
    </div>
  );
};

interface CoverFieldProps {
  repositoryId: string;
  initialUrl: string | null;
}

/**
 * 대표 이미지: 고르면 바로 올려 프로젝트에 연결 (저장 버튼과 별개)
 * - "자동 이미지로" 는 직접 올린 이미지를 떼고 이름으로 만든 이미지를 씀
 */
const CoverField = ({ repositoryId, initialUrl }: CoverFieldProps) => {
  const { i18n } = useLingui();
  const router = useLocalizedRouter();
  const inputId = useId();
  const [url, setUrl] = useState(initialUrl);
  const [notice, setNotice] = useState<MessageDescriptor | null>(null);
  const [isPending, startTransition] = useTransition();

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];

    // 같은 파일을 다시 고를 수 있도록 비움
    event.target.value = '';

    if (!file) {
      return;
    }

    setNotice(null);
    startTransition(async () => {
      const outcome = await uploadComlogCoverFile(
        coverDeps,
        repositoryId,
        file,
      );

      if (outcome.status === 'ok') {
        setUrl(outcome.url);
        router.refresh();
        return;
      }

      setNotice(
        COVER_MESSAGES[
          outcome.status === 'unsupported' ? outcome.reason : outcome.status
        ],
      );
    });
  };

  const resetToAuto = () => {
    setNotice(null);
    startTransition(async () => {
      try {
        const result = await saveComlogProject(repositoryId, {
          coverImageId: null,
        });

        if (result === 'ok') {
          setUrl(null);
          router.refresh();
          return;
        }

        setNotice(COVER_MESSAGES.failed);
      } catch (error) {
        reportError(error, 'studio.comlog.cover-reset');
        setNotice(COVER_MESSAGES.failed);
      }
    });
  };

  return (
    <div className="flex flex-col gap-2">
      <span className={LABEL_CLASS}>
        <Trans>대표 이미지</Trans>
      </span>
      {url ? (
        // 공개 버킷의 WebP 주소를 그대로 씀
        <img
          src={url}
          alt=""
          decoding="async"
          className="aspect-1200/630 w-full max-w-120 rounded border border-line bg-surface object-cover"
        />
      ) : (
        <p className={HINT_CLASS}>
          <Trans>
            직접 올린 이미지가 없어 프로젝트 이름으로 만든 자동 이미지를 씁니다.
          </Trans>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <label
          htmlFor={inputId}
          aria-disabled={isPending}
          className={`h-9 cursor-pointer text-[12px] leading-[normal] font-medium has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand aria-disabled:pointer-events-none aria-disabled:opacity-50 ${OUTLINE_BUTTON_CLASS}`}
        >
          <input
            id={inputId}
            type="file"
            accept={IMAGE_ACCEPTED_MIME_TYPES.join(',')}
            disabled={isPending}
            onChange={handleFile}
            className="sr-only"
          />
          {url ? <Trans>이미지 바꾸기</Trans> : <Trans>이미지 올리기</Trans>}
        </label>
        {url && (
          <button
            type="button"
            disabled={isPending}
            onClick={resetToAuto}
            className={`h-9 text-[12px] leading-[normal] font-medium ${OUTLINE_BUTTON_CLASS}`}
          >
            <Trans>자동 이미지로</Trans>
          </button>
        )}
        {isPending && (
          <span className="text-ink-faint">
            <Spinner label={<Trans>대표 이미지를 바꾸는 중...</Trans>} />
          </span>
        )}
      </div>
      {notice && (
        <p role="alert" className="text-[12px] leading-[1.6] text-danger">
          {i18n._(notice)}
        </p>
      )}
    </div>
  );
};

interface ComlogProjectEditorProps {
  data: ComlogEditorData;
}

/**
 * comlog 프로젝트 소개 편집 (스튜디오 편집기 자리)
 * - 이름, 상태, 소개, 기술 스택, 대표 이미지, GitHub 링크, 데모 링크, 공개 범위, 작성자 표시
 * - 대표 이미지는 고르는 즉시 올리고, 나머지는 저장 버튼으로 한 번에 저장
 * - 꺼짐·숨김 상태와 프리셋 권장은 맨 위 안내로
 */
const ComlogProjectEditor = ({ data }: ComlogProjectEditorProps) => {
  const { t, i18n } = useLingui();
  const router = useLocalizedRouter();
  const { repository } = useStudio();
  const { project, isPrivateRepository, recommendPreset, author } = data;
  const nameId = useId();
  const introId = useId();
  const demoId = useId();
  const githubId = useId();
  const [form, setForm] = useState<ComlogProjectForm>(() => ({
    name: project.name,
    intro: project.intro,
    status: project.status,
    techStack: project.techStack,
    githubLinkVisible: project.showGithubLink && !isPrivateRepository,
    demoUrl: project.demoUrl ?? '',
    visibility: project.visibility,
    author: toAuthorDisplayDraft(author.initial),
  }));
  const [problem, setProblem] = useState<ComlogFormProblem | null>(null);
  const [notice, setNotice] = useState<SaveNotice>(null);
  const [isPending, startTransition] = useTransition();
  // 작성자는 비공개 프로젝트 페이지도 볼 수 있으므로 공개 범위와 상관없이 바로가기를 둠
  // (꺼져 있거나 관리자가 숨긴 프로젝트는 작성자에게도 404 라 숨김)
  const canOpenProjectPage = project.enabled && !project.isHidden;

  const update = (patch: Partial<ComlogProjectForm>) => {
    setForm((previous) => ({ ...previous, ...patch }));
    setNotice(null);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (isPending) {
      return;
    }

    const result = toComlogProjectPatch(form, { isPrivateRepository });

    if (result.status === 'invalid') {
      setProblem(result.problem);
      setNotice(null);
      return;
    }

    setProblem(null);
    startTransition(async () => {
      try {
        const saved = await saveComlogProject(repository.id, result.patch);

        setNotice(saved === 'ok' ? 'saved' : saved);

        // 프로젝트 상태(초안 목록의 comlog 항목)와 공개 주소(slug)를 새 값으로
        if (saved === 'ok') {
          router.refresh();
        }
      } catch (error) {
        reportError(error, 'studio.comlog.save');
        setNotice('error');
      }
    });
  };

  return (
    <div
      className={`flex flex-1 flex-col px-4 pt-4 pb-10 pc:h-dvh pc:px-10 pc:pt-7 ${THIN_SCROLL_CLASS}`}
    >
      <StudioMobileNav className="mb-4" />
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-[20px] leading-[normal] font-bold tracking-[-0.3px] text-ink">
            <Trans>프로젝트 소개</Trans>
          </h1>
          {canOpenProjectPage && (
            <div className="flex items-center gap-2">
              {project.visibility === 'private' && (
                <span className="text-[12px] leading-[normal] text-ink-faint">
                  <Trans>비공개 · 나만 볼 수 있어요</Trans>
                </span>
              )}
              <LocalizedAnchor
                href={getComlogProjectPath(project)}
                target="_blank"
                rel="noreferrer"
                className={`h-8 text-[12px] leading-[normal] font-medium ${OUTLINE_BUTTON_CLASS}`}
              >
                <Trans>내 comlog 보기</Trans>
                <ExternalLink aria-hidden size={14} strokeWidth={2.25} />
              </LocalizedAnchor>
            </div>
          )}
        </header>

        {project.isHidden && (
          <p role="status" className={`${NOTICE_CLASS} text-danger`}>
            <Trans>
              관리자가 이 프로젝트를 숨겼습니다. 프로젝트와 회차가 공개 화면에
              보이지 않습니다.
            </Trans>
            {project.banReason && (
              <>
                {' '}
                <Trans>사유: {project.banReason}</Trans>
              </>
            )}
          </p>
        )}
        {!project.enabled && (
          <p role="status" className={NOTICE_CLASS}>
            <Trans>
              comlog 가 꺼져 있어 공개 화면에 보이지 않습니다. 저장소 설정에서
              다시 켤 수 있어요.
            </Trans>
          </p>
        )}
        {recommendPreset && (
          <p role="status" className={NOTICE_CLASS}>
            <Trans>
              프리셋에 프로젝트 개요와 목적을 적어 두면 회차 품질이 좋아져요.
              저장소 설정의 자동 초안 프리셋에서 적을 수 있습니다.
            </Trans>
          </p>
        )}

        <form
          noValidate
          onSubmit={handleSubmit}
          className="flex flex-col gap-7"
        >
          <div className="flex flex-col gap-2">
            <label htmlFor={nameId} className={LABEL_CLASS}>
              <Trans>이름</Trans>
            </label>
            <input
              id={nameId}
              type="text"
              value={form.name}
              maxLength={COMLOG_NAME_MAX_LENGTH * 2}
              aria-invalid={problem === 'name'}
              onChange={(event) => update({ name: event.target.value })}
              className={`h-9 ${FIELD_CLASS}`}
            />
          </div>

          <fieldset className="flex flex-col gap-2">
            <legend className={`mb-2 ${LABEL_CLASS}`}>
              <Trans>상태</Trans>
            </legend>
            <div className="flex gap-5">
              {(['in_progress', 'completed'] as const).map((value) => (
                <label
                  key={value}
                  className="flex cursor-pointer items-center gap-2 text-[13px] leading-[normal] text-ink"
                >
                  <input
                    type="radio"
                    name="comlog-status"
                    value={value}
                    checked={form.status === value}
                    onChange={() => update({ status: value })}
                    className="accent-brand"
                  />
                  {i18n._(STATUS_LABELS[value])}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="flex flex-col gap-2">
            <label htmlFor={introId} className={LABEL_CLASS}>
              <Trans>소개</Trans>
            </label>
            <textarea
              id={introId}
              value={form.intro}
              rows={6}
              aria-invalid={problem === 'intro'}
              placeholder={t`어떤 프로젝트인지, 왜 만들고 있는지 적어 주세요`}
              onChange={(event) => update({ intro: event.target.value })}
              className={`resize-y py-2 ${FIELD_CLASS}`}
            />
            <p className={`${HINT_CLASS} text-right font-mono`}>
              {[...form.intro].length}/{COMLOG_INTRO_MAX_LENGTH}
            </p>
          </div>

          <TechStackField
            value={form.techStack}
            onChange={(techStack) => update({ techStack })}
          />

          <CoverField
            repositoryId={repository.id}
            initialUrl={project.coverUrl}
          />

          <div className="flex flex-col gap-2">
            <label
              htmlFor={githubId}
              className="flex w-fit cursor-pointer items-center gap-2.5 text-[13px] leading-[normal] text-ink has-disabled:cursor-not-allowed has-disabled:text-ink-subtle"
            >
              <input
                id={githubId}
                type="checkbox"
                checked={form.githubLinkVisible}
                disabled={isPrivateRepository}
                onChange={(event) =>
                  update({ githubLinkVisible: event.target.checked })
                }
                className="accent-brand"
              />
              <Trans>GitHub 저장소 링크 보이기</Trans>
            </label>
            {isPrivateRepository && (
              <p className={HINT_CLASS}>
                <Trans>
                  비공개 저장소라 GitHub 링크를 보일 수 없습니다. 저장소를
                  공개로 바꾸면 켤 수 있어요.
                </Trans>
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor={demoId} className={LABEL_CLASS}>
              <Trans>데모 링크</Trans>
            </label>
            <input
              id={demoId}
              type="url"
              inputMode="url"
              value={form.demoUrl}
              placeholder="https://"
              aria-invalid={problem === 'demo_url'}
              onChange={(event) => update({ demoUrl: event.target.value })}
              className={`h-9 ${FIELD_CLASS}`}
            />
          </div>

          <fieldset className="flex flex-col gap-2">
            <legend className={`mb-2 ${LABEL_CLASS}`}>
              <Trans>공개 범위</Trans>
            </legend>
            {(['public', 'unlisted', 'private'] as const).map((value) => (
              // 라벨 문구가 번역 함수 호출 결과라 린트가 접근 가능한 이름을 찾지 못함
              // eslint-disable-next-line jsx-a11y/label-has-associated-control
              <label
                key={value}
                className={`flex cursor-pointer items-start gap-2.5 rounded border p-3 ${
                  form.visibility === value
                    ? 'border-brand bg-surface'
                    : 'border-line'
                }`}
              >
                <input
                  type="radio"
                  name="comlog-visibility"
                  value={value}
                  checked={form.visibility === value}
                  onChange={() => update({ visibility: value })}
                  className="mt-0.5 accent-brand"
                />
                <span className="flex flex-col gap-1">
                  <span className="text-[13px] leading-[normal] font-medium text-ink">
                    {i18n._(VISIBILITY_OPTIONS[value].label)}
                  </span>
                  <span className={HINT_CLASS}>
                    {i18n._(VISIBILITY_OPTIONS[value].description)}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>

          <PublishAuthorFields
            identity={author.identity}
            value={form.author}
            onChange={(next) => update({ author: next })}
          />

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-5">
            <p
              role="status"
              className={`mr-auto text-[12px] leading-[1.6] break-keep ${
                notice === 'saved' ? 'text-ink-muted' : 'text-danger'
              }`}
            >
              {problem && i18n._(PROBLEM_MESSAGES[problem])}
              {notice === 'saved' && <Trans>저장했습니다.</Trans>}
              {notice === 'invalid' && (
                <Trans>
                  저장할 수 없는 값이 있습니다. 입력을 확인해 주세요.
                </Trans>
              )}
              {notice === 'not_found' && (
                <Trans>comlog 프로젝트를 찾을 수 없습니다.</Trans>
              )}
              {notice === 'error' && (
                <Trans>저장하지 못했습니다. 다시 시도해 주세요.</Trans>
              )}
            </p>
            <button
              type="submit"
              disabled={isPending}
              className={`h-9 min-w-20 ${BRAND_BUTTON_CLASS}`}
            >
              {isPending ? (
                <Spinner label={<Trans>저장하는 중...</Trans>} />
              ) : (
                <Trans>저장</Trans>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default ComlogProjectEditor;
