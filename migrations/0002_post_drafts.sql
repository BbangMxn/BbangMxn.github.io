-- 자동 저장용 임시본: 글 하나에 한 줄 (JSON 으로 속성 + 한국어 · 일본어 글 전체)
-- 쓰는 동안은 여기만 고침 (한 번에 1줄 쓰기, HTML 변환 없음) → '반영' 하면 post_texts 로 옮기고 지움
CREATE TABLE post_drafts (
  post_id INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
