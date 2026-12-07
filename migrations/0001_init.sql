-- bbang 블로그 D1 구조
-- 언어별 글자는 *_texts 표에 (ko · ja). 한쪽만 있으면 화면은 있는 쪽을 보여 줌
-- 사진 · 첨부 파일은 R2에, 여기에는 R2 열쇠(key)만

-- 폴더: 프로젝트 또는 일반 폴더(노트)
CREATE TABLE folders (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'note' CHECK (kind IN ('project', 'note')),
  cover TEXT,                                   -- R2 key
  langs TEXT NOT NULL DEFAULT '[]',             -- JSON 배열, 첫 번째가 메인 언어
  period TEXT,
  state TEXT,
  link TEXT,
  featured INTEGER,                             -- 포트폴리오 대표 사례 순서 (없으면 안 나옴)
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE folder_texts (
  folder_id INTEGER NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
  lang TEXT NOT NULL CHECK (lang IN ('ko', 'ja')),
  title TEXT NOT NULL,
  line TEXT,                                    -- 한 줄 소개
  role TEXT,
  result TEXT,
  intro_md TEXT NOT NULL DEFAULT '',
  intro_html TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (folder_id, lang)
);

-- 글: 언어와 상관없는 속성
CREATE TABLE posts (
  id INTEGER PRIMARY KEY,
  folder_id INTEGER NOT NULL REFERENCES folders(id) ON DELETE RESTRICT,
  slug TEXT NOT NULL,
  name TEXT,                                    -- 옵시디언 파일 이름 ([[링크]] 찾기용)
  date TEXT NOT NULL,                           -- YYYY-MM-DD
  draft INTEGER NOT NULL DEFAULT 1,
  tags TEXT NOT NULL DEFAULT '[]',              -- JSON 배열
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (folder_id, slug)
);
CREATE INDEX posts_by_date ON posts (draft, date DESC);

CREATE TABLE post_texts (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  lang TEXT NOT NULL CHECK (lang IN ('ko', 'ja')),
  title TEXT NOT NULL,
  description TEXT,
  body_md TEXT NOT NULL DEFAULT '',
  body_html TEXT NOT NULL DEFAULT '',           -- 저장할 때 만들어 둔 HTML
  headings TEXT NOT NULL DEFAULT '[]',          -- JSON [{ depth, slug, text }]
  chars INTEGER NOT NULL DEFAULT 0,             -- 읽는 시간 계산용
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (post_id, lang)
);

-- 프로필: lang '' = 언어 공통(사진 · 경력 시작 · 연락 · 기술), ko · ja = 글자
CREATE TABLE profile (
  lang TEXT PRIMARY KEY CHECK (lang IN ('', 'ko', 'ja')),
  data TEXT NOT NULL DEFAULT '{}'
);

-- 경력
CREATE TABLE career (
  id INTEGER PRIMARY KEY,
  from_ym TEXT,                                 -- '2025-04'
  to_ym TEXT,                                   -- 비우면 진행 중
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE career_texts (
  career_id INTEGER NOT NULL REFERENCES career(id) ON DELETE CASCADE,
  lang TEXT NOT NULL CHECK (lang IN ('ko', 'ja')),
  title TEXT NOT NULL,
  desc TEXT,
  when_text TEXT,                               -- 날짜 대신 직접 쓰는 표시
  PRIMARY KEY (career_id, lang)
);

-- R2에 올린 파일 목록
CREATE TABLE media (
  key TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
