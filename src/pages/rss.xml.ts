import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import { loadVault } from '../lib/vault';
import { t } from '../lib/i18n';

// /rss.xml (한국어) · /ja/rss.xml (일본어)
export async function GET(context: APIContext) {
  const lang = context.locals.lang;
  const v = await loadVault(lang);   // 로그인했어도 공개된 글만 — 구독 주소는 남에게도 나감
  const d = t(lang);
  return rss({
    title: `bbang · ${d.site}`,
    description: v.profile.headline ?? d.siteDesc,
    site: context.site!,
    customData: `<language>${lang}</language>`,
    items: v.allPosts().map((p) => ({
      title: p.title,
      pubDate: p.date,
      description: p.description,
      link: p.url,
      categories: [p.folder.title, ...p.tags]
    }))
  });
}
