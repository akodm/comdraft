import Image from 'next/image';
import { ExternalLink } from 'lucide-react';
import { Trans, useLingui } from '@lingui/react/macro';
import {
  PrivateBadge,
  ProjectStatusBadge,
  UnlistedBadge,
} from '@/components/comlog/project-badges';
import GithubIcon from '@/components/shared/github-icon';
import type { ComlogProjectView } from '@/lib/comlog/queries';

interface ProjectIntroProps {
  project: ComlogProjectView;
  // 작성자에게만 프로젝트 공개 범위(비공개·일부 공개)를 표시
  isOwner: boolean;
}

const LINK_CLASS =
  'inline-flex h-9 items-center gap-1.5 rounded border border-line px-3 text-[13px] font-medium text-ink transition-colors hover:bg-surface';

/**
 * 프로젝트 페이지 상단 소개: 대표 이미지, 상태, 이름, 작성자, 소개 본문, 기술 스택, 링크
 * - 작성자는 프로젝트의 작성자 표시 설정을 따름 (회차마다 고른 설정이 아님)
 * - GitHub 링크는 조회에서 저장소 공개 여부까지 확인한 githubUrl 이 있을 때만, 이름은 프로젝트 이름만 씀
 */
const ProjectIntro = ({ project, isOwner }: ProjectIntroProps) => {
  const { t } = useLingui();
  const { name, author } = project;
  const authorContent = (
    <>
      {author.image && (
        <Image
          src={author.image}
          alt=""
          width={28}
          height={28}
          className="size-7 rounded-full"
        />
      )}
      <span className="font-medium text-ink group-hover:underline">
        {author.name}
      </span>
    </>
  );

  return (
    <header className="flex flex-col gap-5 pc:gap-6">
      {project.coverUrl && (
        // 공개 버킷의 WebP 주소를 그대로 씀
        <img
          src={project.coverUrl}
          alt=""
          decoding="async"
          className="aspect-1200/630 w-full rounded border border-line bg-surface object-cover"
        />
      )}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <ProjectStatusBadge status={project.status} />
          {isOwner && project.visibility === 'private' && <PrivateBadge />}
          {isOwner && project.visibility === 'unlisted' && <UnlistedBadge />}
        </div>
        <h1 className="text-[24px] leading-[1.4] font-bold tracking-[-0.8px] wrap-break-word text-ink pc:text-[32px] pc:tracking-[-1px]">
          {name}
        </h1>
        <div className="flex items-center text-[13px] text-ink-muted pc:text-[14px]">
          {author.profileUrl ? (
            <a
              href={author.profileUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="group flex items-center gap-x-2.5"
            >
              {authorContent}
            </a>
          ) : (
            <span className="flex items-center gap-x-2.5">{authorContent}</span>
          )}
        </div>
      </div>
      {project.intro && (
        <p className="text-[15px] leading-[1.8] wrap-break-word whitespace-pre-line text-ink-muted pc:text-[16px]">
          {project.intro}
        </p>
      )}
      {project.techStack.length > 0 && (
        <ul aria-label={t`기술 스택`} className="flex flex-wrap gap-2">
          {project.techStack.map((tech) => (
            <li
              key={tech}
              className="rounded-full bg-brand-soft px-3 py-1 font-mono text-[12px] text-brand"
            >
              {tech}
            </li>
          ))}
        </ul>
      )}
      {(project.githubUrl || project.demoUrl) && (
        <div className="flex flex-wrap gap-2">
          {project.githubUrl && (
            <a
              href={project.githubUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t`${name} GitHub 저장소`}
              className={LINK_CLASS}
            >
              <GithubIcon className="size-4" />
              GitHub
            </a>
          )}
          {project.demoUrl && (
            <a
              href={project.demoUrl}
              target="_blank"
              // 사용자가 넣은 외부 링크라 검색 엔진에 추천 링크로 넘기지 않음 (스팸 방지)
              rel="noopener noreferrer nofollow ugc"
              className={LINK_CLASS}
            >
              <ExternalLink
                aria-hidden="true"
                className="size-4"
                strokeWidth={1.8}
              />
              <Trans>데모</Trans>
            </a>
          )}
        </div>
      )}
    </header>
  );
};

export default ProjectIntro;
