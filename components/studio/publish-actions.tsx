'use client';

import { useId, useState, type ReactNode } from 'react';
import Image from 'next/image';
import { Trans, useLingui } from '@lingui/react/macro';
import type { Editor } from '@tiptap/react';
import ConfirmDialog from '@/components/shared/confirm-dialog';
import LocalizedAnchor from '@/components/shared/localized-anchor';
import PublishDialog, {
  type PublishFailure,
  type PublishLanguage,
} from '@/components/studio/publish-dialog';
import {
  getPublishActions,
  resolvePublishState,
} from '@/components/studio/publish-state';
import { useStudio } from '@/components/studio/studio-context';
import {
  BRAND_BUTTON_CLASS,
  ICON_BUTTON_CLASS,
} from '@/components/studio/studio-styles';
import { useDropdown } from '@/hooks/use-dropdown';
import { useLocale } from '@/hooks/use-locale';
import { useLocalizedRouter } from '@/hooks/use-localized-router';
import { publishDraft, unpublishDraft } from '@/lib/actions/posts';
import { getComlogEntryPath } from '@/lib/comlog/paths';
import type { PostVisibility } from '@/lib/db/schema';
import type { AuthorDisplaySettings } from '@/lib/posts/author-display';
import { checkPublishable } from '@/lib/posts/post-content';
import { getPostPath } from '@/lib/posts/post-path';
import type { StudioDraft } from '@/lib/studio/queries';
import { getPublishRejection } from '@/lib/translation/after-publish';
import type { TranslationErrorCode } from '@/lib/translation/contract';
import { reportError } from '@/lib/observability/report-error';

const DEFAULT_VISIBILITY: PostVisibility = 'public';

// 게시된 글의 로케일 없는 공개 주소 (회차인데 프로젝트를 모르면 null)
const getPublishedPath = (
  draft: StudioDraft,
  post: { id: string; slug: string },
): string | null => {
  if (draft.kind === 'post') {
    return getPostPath(post);
  }

  return draft.comlogProject
    ? getComlogEntryPath(draft.comlogProject, post)
    : null;
};

// 서버 확인과 같은 검사를 현재 본문에 적용 (빈칸은 채웠든 아니든 모두 셈)
const inspectContent = (editor: Editor | null) => {
  try {
    const check = checkPublishable(editor?.getJSON() ?? {});

    return {
      blankCount: check.status === 'has_blanks' ? check.count : 0,
      hasNoTitle: check.status === 'no_title',
    };
  } catch (error) {
    reportError(error, 'studio.publish.inspect', {}, { omitMessage: true });
    return { blankCount: 0, hasNoTitle: true };
  }
};

interface PublishActionsProps {
  repositoryId: string;
  // null 이면 새 초안 (게시할 수 없음)
  draft: StudioDraft | null;
  editor: Editor | null;
  // AI 작성 중이라 게시와 게시 취소 불가
  isLocked: boolean;
  // 게시 전에 진행 중인 자동 저장을 마무리 (게시가 현재 본문을 저장하므로 대기 중인 저장은 버림)
  settle: () => Promise<void>;
  // 게시 전에 편집기의 blob 이미지를 모두 올림 (못 올린 이미지가 남으면 false)
  uploadImages: () => Promise<boolean>;
  // 게시하지 못했을 때 버려진 대기 저장을 다시 예약
  onResave: (editor: Editor) => void;
  // 게시는 됐지만 번역 요청이 거절됨 (편집기에 머물고 상태 줄이 사유를 보임)
  onTranslationRejected: (postId: string, code: TranslationErrorCode) => void;
  // 게시를 마치고 게시된 글로 이동하기 직전 (편집기가 서버를 더 부르지 않도록)
  onLeave: () => void;
}

type OpenDialog = 'publish' | 'unpublish' | null;

/**
 * 편집기 상단의 게시 버튼 묶음
 * - 게시 전: 게시하기 / 게시 후: 다시 게시 + (글 보기, 게시 취소) 메뉴
 * - 게시와 다시 게시는 확인 창에서 공개 범위를 고른 뒤 진행
 */
const PublishActions = ({
  repositoryId,
  draft,
  editor,
  isLocked,
  settle,
  uploadImages,
  onResave,
  onTranslationRejected,
  onLeave,
}: PublishActionsProps) => {
  const { t } = useLingui();
  const locale = useLocale();
  const router = useLocalizedRouter();
  const menuId = useId();
  const {
    repository,
    draftPublishStates,
    draftStatuses,
    setDraftTitle,
    setDraftPublishState,
  } = useStudio();
  const { isOpen, toggle, containerRef, triggerRef, firstItemRef, handleBlur } =
    useDropdown<HTMLAnchorElement>();
  const [openDialog, setOpenDialog] = useState<OpenDialog>(null);
  const [content, setContent] = useState({ blankCount: 0, hasNoTitle: false });
  const [failure, setFailure] = useState<PublishFailure | null>(null);
  const [hasUnpublishError, setHasUnpublishError] = useState(false);
  // 임시 조치된 글이라 게시 취소가 막힘 (일반 실패와 안내 문구가 다름)
  const [isUnpublishBanned, setIsUnpublishBanned] = useState(false);
  const [isPending, setIsPending] = useState(false);

  const publishState = resolvePublishState(
    { status: draft?.status ?? 'draft', post: draft?.post ?? null },
    draft ? draftPublishStates[draft.id] : undefined,
    draft ? draftStatuses[draft.id] : undefined,
  );
  const { primary, canView, canUnpublish } = getPublishActions(publishState);
  const isDisabled = !draft || isLocked;
  // 게시된 글의 공개 주소 (회차는 프로젝트 주소 아래, 프로젝트를 모르면 글 보기 링크 없음)
  const viewPath =
    draft && publishState.post
      ? getPublishedPath(draft, publishState.post)
      : null;
  const canViewPost = canView && viewPath !== null;
  const hasMenu = canViewPost || canUnpublish;

  const closeDialog = () => {
    if (!isPending) {
      setOpenDialog(null);
    }
  };

  const openPublishDialog = () => {
    setContent(inspectContent(editor));
    setFailure(null);
    setOpenDialog('publish');
  };

  const handlePublish = async (
    visibility: PostVisibility,
    authorDisplay: AuthorDisplaySettings,
    language: PublishLanguage,
  ) => {
    if (!draft || !editor || isPending) {
      return;
    }

    setIsPending(true);
    setFailure(null);

    try {
      // 진행 중인 자동 저장이 끝난 뒤에 게시 (옛 본문 저장이 게시를 덮어쓰지 않도록)
      await settle();

      // 이미지를 마저 올리고, 못 올린 이미지가 남으면 게시하지 않음 (게시하면 그 이미지가 빠짐)
      if (!(await uploadImages())) {
        onResave(editor);
        setFailure('images');
        return;
      }

      const result = await publishDraft(
        repositoryId,
        draft.id,
        JSON.stringify(editor.getJSON()),
        visibility,
        language.locale,
        authorDisplay,
        language.translate,
      );

      if (result.status === 'published') {
        const rejection = getPublishRejection(result.translation);

        // 이동할 때는 아래 게시 상태 반영이 번역 상태 줄의 읽기를 부르지 않도록 먼저 알림
        if (!rejection) {
          onLeave();
        }

        // 게시가 저장한 제목과 게시 상태를 화면(사이드바, 메뉴)에 바로 반영
        setDraftTitle(draft.id, result.title);
        setDraftPublishState(draft.id, {
          status: 'published',
          post: {
            id: result.id,
            slug: result.slug,
            visibility: result.visibility,
          },
        });
        setOpenDialog(null);

        // 번역 요청이 거절됐으면 사유를 보이도록 편집기에 머묾 (글은 게시됨)
        if (rejection) {
          onTranslationRejected(result.id, rejection);
          return;
        }

        // 게시가 끝났음을 결과로 보여 주도록 게시된 글로 이동 (본문은 게시가 저장함, 회차는 comlog 주소)
        router.push(result.path);
        return;
      }

      // 게시하지 못해도 방금 settle 이 버린 저장 대기분을 되살림
      onResave(editor);

      if (result.status === 'has_blanks') {
        setContent({ blankCount: result.count, hasNoTitle: false });
        return;
      }

      setFailure(result.status);
    } catch (error) {
      reportError(error, 'studio.publish');
      onResave(editor);
      setFailure('error');
    } finally {
      setIsPending(false);
    }
  };

  const handleUnpublish = async () => {
    if (!draft || isPending) {
      return;
    }

    setIsPending(true);
    setHasUnpublishError(false);
    setIsUnpublishBanned(false);

    try {
      const result = await unpublishDraft(repositoryId, draft.id);

      if (result.status === 'unpublished') {
        setDraftPublishState(draft.id, { status: 'draft', post: null });
        setOpenDialog(null);
        return;
      }

      if (result.status === 'banned') {
        setIsUnpublishBanned(true);
        return;
      }

      setHasUnpublishError(true);
    } catch (error) {
      reportError(error, 'studio.unpublish');
      setHasUnpublishError(true);
    } finally {
      setIsPending(false);
    }
  };

  // 게시 취소 확인 창의 오류 문구 (임시 조치로 막힌 경우와 일반 실패를 구분)
  let unpublishError: ReactNode;

  if (isUnpublishBanned) {
    unpublishError = (
      <Trans>
        임시 조치된 글은 게시를 취소할 수 없습니다. 조치에 대한 문의는
        운영자에게 해 주세요.
      </Trans>
    );
  } else if (hasUnpublishError) {
    unpublishError = (
      <Trans>게시를 취소하지 못했습니다. 다시 시도해주세요.</Trans>
    );
  }

  return (
    <>
      <button
        type="button"
        disabled={isDisabled}
        onClick={openPublishDialog}
        className={`h-8 pc:h-8.5 ${BRAND_BUTTON_CLASS}`}
      >
        {primary === 'republish' ? (
          <Trans>다시 게시</Trans>
        ) : (
          <Trans>게시하기</Trans>
        )}
      </button>
      {hasMenu && (
        <div ref={containerRef} onBlur={handleBlur} className="relative">
          <button
            ref={triggerRef}
            type="button"
            disabled={isDisabled}
            aria-label={t`게시 메뉴`}
            aria-expanded={isOpen}
            aria-controls={menuId}
            onClick={toggle}
            className={`size-8 pc:size-8.5 ${ICON_BUTTON_CLASS} ${isOpen ? 'bg-line/60' : 'hover:bg-line/60'}`}
          >
            <Image
              src="/images/studio/ellipsis.svg"
              alt=""
              width={17}
              height={17}
            />
          </button>
          {isOpen && (
            <div
              id={menuId}
              className="animate-dropdown absolute top-[calc(100%+8px)] right-0 z-20 w-33 rounded border border-line bg-white"
            >
              {canViewPost && viewPath && (
                <LocalizedAnchor
                  ref={firstItemRef}
                  href={viewPath}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={toggle}
                  className="flex h-11 w-full items-center gap-2.5 rounded px-3.5 text-left text-[13px] leading-[normal] text-ink outline-none hover:bg-surface focus:bg-surface"
                >
                  <Image
                    src="/images/studio/external-link.svg"
                    alt=""
                    width={16}
                    height={16}
                  />
                  <Trans>글 보기</Trans>
                </LocalizedAnchor>
              )}
              {canUnpublish && (
                <button
                  type="button"
                  onClick={() => {
                    toggle();
                    setHasUnpublishError(false);
                    setIsUnpublishBanned(false);
                    setOpenDialog('unpublish');
                  }}
                  className="flex h-11 w-full items-center gap-2.5 rounded px-3.5 text-left text-[13px] leading-[normal] text-danger outline-none hover:bg-surface focus:bg-surface"
                >
                  <Image
                    src="/images/studio/eye-off.svg"
                    alt=""
                    width={16}
                    height={16}
                  />
                  <Trans>게시 취소</Trans>
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {openDialog === 'publish' && draft && (
        <PublishDialog
          kind={draft.kind}
          projectVisibility={draft.projectVisibility}
          isRepublish={primary === 'republish'}
          initialVisibility={
            publishState.post?.visibility ?? DEFAULT_VISIBILITY
          }
          author={draft.publishAuthor}
          isPrivateRepository={repository.isPrivate}
          initialLocale={draft.publishTranslation.sourceLocale ?? locale}
          translation={draft.publishTranslation}
          blankCount={content.blankCount}
          hasNoTitle={content.hasNoTitle}
          failure={failure}
          isPending={isPending}
          onSubmit={(visibility, authorDisplay, language) =>
            void handlePublish(visibility, authorDisplay, language)
          }
          onClose={closeDialog}
        />
      )}
      {openDialog === 'unpublish' && (
        <ConfirmDialog
          title={t`게시 취소`}
          description={
            <Trans>게시를 취소하면 공개 주소가 더 이상 열리지 않습니다</Trans>
          }
          confirmLabel={t`게시 취소`}
          tone="danger"
          isPending={isPending}
          error={unpublishError}
          onConfirm={() => void handleUnpublish()}
          onClose={closeDialog}
        />
      )}
    </>
  );
};

export default PublishActions;
