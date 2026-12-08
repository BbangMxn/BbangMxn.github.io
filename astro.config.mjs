// @ts-check
import { defineConfig, fontProviders } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';

// 사이트 전체를 Cloudflare Worker 에서 요청마다 그림 (글 · 프로필은 D1, 사진은 R2)
export default defineConfig({
  // 도메인이 정해지면 바꿈 — canonical · RSS · sitemap 주소에 쓰임
  site: process.env.SITE_URL ?? 'https://blog.bbangmxn.com',
  output: 'server',
  adapter: cloudflare({ imageService: 'passthrough' }),
  trailingSlash: 'ignore',
  // 로그인은 직접 만든 쿠키(bb_session)를 씀 → Astro 세션(KV) 은 끔 (배포 때 KV 를 만들지 않게)
  session: false,
  // 글꼴: 빌드할 때 내려받아 사이트에 직접 담음 (외부 글꼴 서버에 의존하지 않음)
  //   한글 · 영문은 IBM Plex Sans KR, 일본어(가나 · 한자)는 같은 디자인의 IBM Plex Sans JP — KR 글꼴에는 일본어 글자가 없다
  //   fallbacks 를 비워 두고 글꼴 순서는 tokens.css 의 --sans · --mono 에서 한 번에 정함
  //   (여기서 sans-serif 로 끝내면 그 뒤에 적은 글꼴은 영영 쓰이지 않는다)
  fonts: [
    {
      provider: fontProviders.google(),
      name: 'IBM Plex Sans KR',
      cssVariable: '--font-sans',
      weights: [400, 500, 600],
      styles: ['normal'],
      fallbacks: []
    },
    {
      provider: fontProviders.google(),
      name: 'IBM Plex Sans JP',
      cssVariable: '--font-jp',
      weights: [400, 500, 600],
      styles: ['normal'],
      fallbacks: []
    },
    {
      provider: fontProviders.google(),
      name: 'IBM Plex Mono',
      cssVariable: '--font-mono',
      weights: [400, 500],
      styles: ['normal'],
      subsets: ['latin'],
      fallbacks: []
    }
  ]
});
