import 'server-only';
import { revalidatePath } from 'next/cache';
import { LOCALES, localizePath } from '@/lib/i18n/config';
import { revalidateSitemap } from '@/lib/seo/revalidate-sitemap';

/** comlog 공개 화면 캐시 비우기: /comlog 아래(목록·프로젝트·회차)를 모든 로케일에서 한 번에, 사이트맵과 함께 */
export const revalidateComlogPages = () => {
  for (const locale of LOCALES) {
    revalidatePath(localizePath(locale, '/comlog'), 'layout');
  }

  revalidateSitemap();
};
