// 언어: 한국어(기본, 주소 /) · 일본어(주소 /ja/)
// 화면 고정 문구는 여기 한 곳. 글 · 프로필 글자는 D1 의 *_texts 에 언어별로
export type Lang = 'ko' | 'ja';
export const LANGS: Lang[] = ['ko', 'ja'];
export const LANG_NAME: Record<Lang, string> = { ko: '한국어', ja: '日本語' };
export const other = (l: Lang): Lang => (l === 'ko' ? 'ja' : 'ko');

/** 글자가 실제로 쓰인 언어 — 일본어 화면에 번역을 비워 둔 한국어 글자가 그대로 나올 때(또는 그 반대)
 *  lang 을 붙여 글꼴 순서 · 줄바꿈 규칙이 글자를 따라가게 함. 화면 언어와 같거나 한자 · 영문뿐이면 undefined */
export const langOf = (text: unknown, page: Lang): Lang | undefined => {
  const s = String(text ?? '');
  const l = /[가-힣]/.test(s) ? 'ko' : /[぀-ヿ]/.test(s) ? 'ja' : undefined;
  return l && l !== page ? l : undefined;
};

/** 언어 주소 붙이기: path('/projects/', 'ja') → '/ja/projects/' */
export const path = (p: string, lang: Lang) => (lang === 'ko' ? p : `/ja${p === '/' ? '/' : p}`);
/** 주소에서 언어 떼기: '/ja/projects/' → { lang: 'ja', rest: '/projects/' } */
export function splitLang(pathname: string): { lang: Lang; rest: string } {
  if (pathname === '/ja' || pathname.startsWith('/ja/')) return { lang: 'ja', rest: pathname.slice(3) || '/' };
  return { lang: 'ko', rest: pathname };
}

const dict = {
  ko: {
    site: '개발 기록', siteDesc: '백엔드 개발자의 개발 기록',
    home: '홈', blog: '블로그', projects: '프로젝트', portfolio: '포트폴리오',
    toLight: '화이트', toDark: '블랙', themeLabel: '밝은 화면 / 어두운 화면 바꾸기',
    skip: '본문으로 건너뛰기', toTop: '맨 위로', menu: '주 메뉴', footMenu: '아래 메뉴', profile: '프로필',
    contact: '연락하기', moreProfile: '프로필 더 보기', editProfile: '프로필 편집', studio: '글 관리', secret: '비공개', secretNote: '비공개 글입니다. 로그인한 나만 보입니다.', edit: '고치기', login: '로그인', logout: '로그아웃', ownerView: '주인으로 보는 중', asVisitor: '방문자로 보기',
    fNow: '지금', fStack: '주력', fGoal: '목표', fCareer: '경력',
    yearN: (n: number) => `${n}년차`, since: (ym: string) => `${ym}부터`,
    latest: '최신 글', recentPosts: '최근 글', seeAllPosts: (n: number) => `${n}편 모두 보기`, seeAllProjects: (n: number) => `${n}개 모두 보기`, allPosts: '모든 글', foundPosts: '찾은 글', folderPosts: (f: string) => `${f}의 글`,
    nPosts: (n: number | string) => `${n}편`, newestFirst: '작성일 최신순', oldestFirst: '작성일 오래된순', byNumber: '번호순',
    tags: '태그', nTags: (n: number) => `${n}개 · 많이 쓴 순`, all: '전체',
    search: '글 찾기', searchPh: '제목 · 요약 · 태그로 찾기', noMatch: '맞는 글이 없습니다.', clear: '조건 지우기', filterBy: '폴더로 거르기',
    minRead: (n: number) => `${n}분 읽기`, min: (n: number) => `${n}분`,
    cases: '대표 사례', casesMeta: '문제 → 결과', career: '경력', careerMeta: '진행 중 · 최신순', skills: '기술', skillsMeta: '주황 테두리 = 주력',
    result: '결과', role: '역할', link: '링크', main: '메인', devlog: (n: number) => `개발 일지 ${n}편`,
    nProjects: (n: number) => `${n}개 · 최근 글순`, recent: (d: string) => `최근 ${d}`, postsN: (n: number) => `글 ${n}편`,
    projectPosts: '이 프로젝트의 글', folderList: '글 목록', fromStart: (n: number) => `${n}편 · 처음부터 읽기`,
    written: '작성일', folder: '폴더', readTime: '읽는 시간', toc: '목차',
    prev: '이전 글', next: '다음 글', none: '없음', seriesHome: '폴더 소개와 전체 목록', copy: '복사', copied: '복사됨', copyFail: '복사 실패',
    notFound: '없는 페이지', notFoundTitle: '찾는 페이지가 없습니다', notFoundBody: '주소가 바뀌었거나 지워진 글일 수 있습니다.', goHome: '홈으로',
    project: '프로젝트', note: '노트', present: '현재',
    fallback: '이 글은 아직 한국어만 있습니다.', fallbackJa: '이 글은 아직 일본어만 있습니다.',
    year: '년', month: '개월'
  },
  ja: {
    site: '開発記録', siteDesc: 'バックエンドエンジニアの開発記録',
    home: 'ホーム', blog: 'ブログ', projects: 'プロジェクト', portfolio: 'ポートフォリオ',
    toLight: 'ライト', toDark: 'ダーク', themeLabel: 'ライト / ダーク切り替え',
    skip: '本文へスキップ', toTop: 'トップへ', menu: 'メインメニュー', footMenu: 'フッターメニュー', profile: 'プロフィール',
    contact: '連絡する', moreProfile: 'プロフィールを見る', editProfile: 'プロフィール編集', studio: '記事管理', secret: '非公開', secretNote: '非公開の記事です。ログイン中の自分だけに表示されます。', edit: '編集', login: 'ログイン', logout: 'ログアウト', ownerView: '管理者として表示中', asVisitor: '訪問者として表示',
    fNow: '現在', fStack: '主力', fGoal: '目標', fCareer: '経歴',
    yearN: (n: number) => `${n}年目`, since: (ym: string) => `${ym}から`,
    latest: '最新記事', recentPosts: '最近の記事', seeAllPosts: (n: number) => `全${n}件を見る`, seeAllProjects: (n: number) => `全${n}件を見る`, allPosts: 'すべての記事', foundPosts: '検索結果', folderPosts: (f: string) => `${f}の記事`,
    nPosts: (n: number | string) => `${n}件`, newestFirst: '新しい順', oldestFirst: '古い順', byNumber: '番号順',
    tags: 'タグ', nTags: (n: number) => `${n}個 · よく使う順`, all: 'すべて',
    search: '記事検索', searchPh: 'タイトル · 概要 · タグで検索', noMatch: '該当する記事がありません。', clear: '条件をクリア', filterBy: 'フォルダで絞り込む',
    minRead: (n: number) => `${n}分で読めます`, min: (n: number) => `${n}分`,
    cases: '代表事例', casesMeta: '課題 → 結果', career: '経歴', careerMeta: '進行中 · 新しい順', skills: 'スキル', skillsMeta: 'オレンジ枠 = 主力',
    result: '結果', role: '役割', link: 'リンク', main: 'メイン', devlog: (n: number) => `開発日誌 ${n}件`,
    nProjects: (n: number) => `${n}件 · 更新順`, recent: (d: string) => `最新 ${d}`, postsN: (n: number) => `記事 ${n}件`,
    projectPosts: 'このプロジェクトの記事', folderList: '記事一覧', fromStart: (n: number) => `${n}件 · 最初から読む`,
    written: '作成日', folder: 'フォルダ', readTime: '読了時間', toc: '目次',
    prev: '前の記事', next: '次の記事', none: 'なし', seriesHome: 'フォルダ紹介と記事一覧', copy: 'コピー', copied: 'コピー済み', copyFail: 'コピー失敗',
    notFound: 'ページが見つかりません', notFoundTitle: 'お探しのページはありません', notFoundBody: 'アドレスが変わったか、削除された記事の可能性があります。', goHome: 'ホームへ',
    project: 'プロジェクト', note: 'ノート', present: '現在',
    fallback: 'この記事はまだ韓国語のみです。', fallbackJa: 'この記事はまだ日本語のみです。',
    year: '年', month: 'ヶ月'
  }
} as const;

export type Dict = (typeof dict)['ko'];
export const t = (lang: Lang): Dict => dict[lang] as unknown as Dict;
