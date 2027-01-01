/// <reference types="astro/client" />
/// <reference path="../worker-configuration.d.ts" />

declare namespace App {
  interface Locals {
    lang: import('./lib/i18n').Lang;
    path: string;                                   // 언어 앞머리를 떼기 전 원래 주소
    vault: () => Promise<import('./lib/vault').Vault>;
    user?: string;                                  // 글 관리 로그인한 GitHub 아이디
  }
}

// 비밀값 (wrangler secret put / 로컬은 .dev.vars) — wrangler types 가 모르는 것
declare namespace Cloudflare {
  interface Env {
    GITHUB_CLIENT_SECRET: string;
    SESSION_SECRET: string;
    PRIVATE_SITE?: string;                          // '1' 이면 블로그 전체가 비공개
  }
}
