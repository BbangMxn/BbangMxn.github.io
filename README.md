# bbang — 개발 기록 · 포트폴리오

Astro(서버 렌더링) + Cloudflare Workers. 글 · 프로필 · 경력은 **D1**, 사진은 **R2**, 글 관리는 `/studio/`(GitHub 로그인).

| 경로 | 내용 |
|---|---|
| `/`, `/ja/` | 홈 (한국어 · 일본어) |
| `/projects/`, `/portfolio/`, `/<폴더>/`, `/<폴더>/<글>/`, `/tags/<태그>/` | 공개 화면 |
| `/rss.xml`, `/ja/rss.xml`, `/sitemap.xml` | 구독 · 검색엔진 |
| `/studio/` | 글쓰기 작업 공간 (탐색기 · 라이브 미리보기 편집기 · 폴더 정보 #00) |
| `/studio/profile/`, `/studio/career/` | 프로필 · 경력 |
| `/media/<key>` | R2 사진 |

## 로컬에서 쓰기

```powershell
npm install
npm run db:migrate          # 로컬 D1 표 만들기
npm run import:local        # content/ 의 옵시디언 글을 로컬 D1 · R2 로 (처음 한 번)
npm run dev                 # http://localhost:4321/studio/ (개발 서버는 로그인 없이 열림)
```

- 글은 쓰는 동안 임시본에 자동 저장되고, **반영**을 눌러야 사이트에 나갑니다.
- 폴더 · 프로젝트 정보(#00), 프로필, 경력은 **저장**하면 바로 반영됩니다.
- `content/` 는 처음 옮겨 넣을 때만 씁니다. 이후 원본은 D1 입니다.

## 처음 배포 (한 번만)

1. Cloudflare 로그인: `npx wrangler login`
2. D1 · R2 만들기
   ```powershell
   npx wrangler d1 create bbang-blog
   npx wrangler r2 bucket create bbang-blog-media
   ```
   `d1 create` 가 알려 준 `database_id` 를 `wrangler.jsonc` 에 넣습니다.
3. 표 만들기 · 글 옮기기
   ```powershell
   npm run db:migrate:remote
   npm run import:remote       # 주의: 원격 D1 의 글을 모두 지우고 content/ 로 다시 채움 — 처음 한 번만
   ```
4. GitHub OAuth 앱 만들기 (GitHub → Settings → Developer settings → OAuth Apps)
   - Homepage URL: `https://blog.bbangmxn.com/`
   - Authorization callback URL: `https://blog.bbangmxn.com/auth/callback/`
   - Client ID 는 `wrangler.jsonc` 의 `vars.GITHUB_CLIENT_ID` 에 넣습니다.
5. 비밀값 넣기 (파일에 적지 않음)
   ```powershell
   npx wrangler secret put GITHUB_CLIENT_SECRET
   npx wrangler secret put SESSION_SECRET      # 32자 이상 아무 글자
   ```
6. 주소는 `blog.bbangmxn.com` (wrangler.jsonc 의 `routes`·`vars.SITE_URL`, astro.config 의 기본값)
7. 배포: `npm run deploy`
8. 도메인: 배포할 때 `routes` 의 Custom Domain 으로 DNS·인증서가 자동 연결 (bbangmxn.com 이 같은 계정에 있어야 함)

## 그 뒤

- 코드를 고쳤을 때: `npm run deploy`
- 표를 바꿨을 때: `migrations/` 에 새 파일 → `npm run db:migrate:remote` → `npm run deploy`
- 글 관리에 들어올 수 있는 GitHub 계정: `wrangler.jsonc` 의 `ALLOWED_GITHUB` (쉼표로 여러 명)

## 무료 플랜 한도 메모

- D1: 하루 쓰기 10만 줄 · 읽기 500만 줄 (넘으면 그날은 실패). 자동 저장은 한 번에 1줄.
- Workers 무료 플랜은 요청당 CPU 10ms. **반영** 때 코드 색 입히기(shiki)가 길면 넘을 수 있습니다 — 반영이 실패하면 Workers 유료($5/월)를 검토.
