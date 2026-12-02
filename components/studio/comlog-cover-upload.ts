import type {
  RequestComlogCoverUploadResult,
  UploadComlogCoverResult,
} from '@/lib/actions/images';
import { checkImageFile } from '@/lib/images/rules';
import { reportError } from '@/lib/observability/report-error';

/**
 * comlog 프로젝트 대표 이미지 올리기 (Lingui·React 없음, 테스트 대상)
 * - 편집기 이미지와 같은 두 단계: 주소 발급 → 임시 버킷에 원본 → 서버가 WebP 로 바꿔 프로젝트에 연결
 */

export type CoverUploadOutcome =
  | { status: 'ok'; url: string }
  | { status: 'unsupported'; reason: 'heic' | 'type' | 'too_large' }
  | { status: 'rate_limited' | 'not_found' | 'failed' };

export interface CoverUploadDeps {
  request: (repositoryId: string) => Promise<RequestComlogCoverUploadResult>;
  // 임시 버킷에 원본 올리기 (성공 여부)
  upload: (path: string, token: string, file: File) => Promise<boolean>;
  finalize: (
    repositoryId: string,
    uploadId: string,
  ) => Promise<UploadComlogCoverResult>;
}

/** 서버 액션이 던지거나 네트워크가 끊겨도 던지지 않고 failed */
export const uploadComlogCoverFile = async (
  deps: CoverUploadDeps,
  repositoryId: string,
  file: File,
): Promise<CoverUploadOutcome> => {
  const check = checkImageFile(file);

  // 올리기 전 검사의 크기 사유(size)는 서버 결과와 같은 too_large 로 맞춤
  if (!check.ok) {
    return {
      status: 'unsupported',
      reason: check.reason === 'size' ? 'too_large' : check.reason,
    };
  }

  try {
    const ticket = await deps.request(repositoryId);

    if (ticket.status !== 'ok') {
      return { status: ticket.status };
    }

    if (!(await deps.upload(ticket.path, ticket.token, file))) {
      return { status: 'failed' };
    }

    const result = await deps.finalize(repositoryId, ticket.uploadId);

    return result.status === 'ok' ? { status: 'ok', url: result.url } : result;
  } catch (error) {
    reportError(error, 'studio.comlog.cover-upload');
    return { status: 'failed' };
  }
};
