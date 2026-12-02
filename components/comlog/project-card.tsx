import { Trans } from '@lingui/react/macro';
import { ProjectStatusBadge } from '@/components/comlog/project-badges';
import LocalizedLink from '@/components/shared/localized-link';
import { formatDateTime } from '@/lib/dashboard/format';
import {
  getComlogProjectPath,
  getEncodedComlogProjectPath,
} from '@/lib/comlog/paths';
import type { ComlogProjectCard } from '@/lib/comlog/queries';
import { localizePath, type Locale } from '@/lib/i18n/config';

interface ProjectCardProps {
  project: ComlogProjectCard;
  locale: Locale;
}

/**
 * /comlog 목록의 프로젝트 카드: 대표 이미지, 상태, 이름, 소개 앞부분, 작성자·회차 수·최근 업데이트
 * - 대표 이미지가 없으면 프로젝트 오픈그래프 이미지(이름으로 만든 자동 이미지)를 씀
 * - 이름 링크가 카드 전체를 덮어 어디를 눌러도 프로젝트 페이지로 이동
 */
const ProjectCard = ({ project, locale }: ProjectCardProps) => {
  const imageUrl =
    project.coverUrl ??
    localizePath(
      locale,
      `${getEncodedComlogProjectPath(project)}/opengraph-image`,
    );
  const { entryCount } = project;

  return (
    <article className="group relative flex h-full flex-col overflow-hidden rounded border border-line bg-white transition-colors hover:border-ink-subtle">
      {/* 공개 버킷의 WebP 또는 오픈그래프 이미지 주소를 그대로 씀 */}
      <img
        src={imageUrl}
        alt=""
        loading="lazy"
        decoding="async"
        className="aspect-1200/630 w-full border-b border-line bg-surface object-cover"
      />
      <div className="flex flex-1 flex-col gap-2 p-4 pc:p-5">
        <ProjectStatusBadge status={project.status} />
        <h2 className="line-clamp-2 text-[17px] leading-[1.45] font-bold tracking-[-0.3px] wrap-anywhere text-ink pc:text-[19px]">
          <LocalizedLink
            href={getComlogProjectPath(project)}
            className="transition-colors after:absolute after:inset-0 group-hover:text-brand"
          >
            {project.name}
          </LocalizedLink>
        </h2>
        {project.intro && (
          <p className="line-clamp-2 text-[14px] leading-[1.65] wrap-anywhere text-ink-muted">
            {project.intro}
          </p>
        )}
        <div className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 pt-2 text-[13px] text-ink-faint">
          <span className="font-medium text-ink-muted">
            {project.author.name}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <Trans>회차 {entryCount}개</Trans>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <Trans>최근 회차</Trans>{' '}
            <time dateTime={project.latestPublishedAt.toISOString()}>
              {formatDateTime(project.latestPublishedAt, locale)}
            </time>
          </span>
        </div>
      </div>
    </article>
  );
};

export default ProjectCard;
