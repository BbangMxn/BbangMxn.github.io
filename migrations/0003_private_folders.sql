-- 비공개 폴더: 안에 든 글까지 모두 로그인한 주인만 봄 (있던 폴더는 그대로 공개)
ALTER TABLE folders ADD COLUMN private INTEGER NOT NULL DEFAULT 0;
