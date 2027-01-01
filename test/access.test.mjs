import test from 'node:test';
import assert from 'node:assert/strict';
import { safeNext, mediaUrls, isGuardedMedia } from '../src/lib/access.mjs';

test('로그인 뒤에는 이 사이트 안으로만 돌아간다', () => {
  assert.equal(safeNext('/prankster/10-1/'), '/prankster/10-1/');
  assert.equal(safeNext('/ja/blog/?q=a'), '/ja/blog/?q=a');
  assert.equal(safeNext('/studio/post/3/'), '/studio/post/3/');
  for (const bad of [null, '', 'https://evil.test/', '//evil.test/', '/\\evil.test/', '/\t/evil.test/', '/.//evil.test/', 'javascript:alert(1)', '/auth/login/', '/api/studio/posts/', '/media/x.png'])
    assert.equal(safeNext(bad), '/studio/', String(bad));
});

test('사진 주소는 폴더 나누는 / 만 남기고 인코딩한다', () => {
  assert.deepEqual(mediaUrls('posts/a/b.png'), ['/media/posts/a/b.png']);
  assert.deepEqual(mediaUrls('posts/메모/그림 1.png'), ['/media/posts/%EB%A9%94%EB%AA%A8/%EA%B7%B8%EB%A6%BC%201.png', '/media/posts/메모/그림 1.png']);
});

test('프로필 사진 말고는 모두 확인하고 보낸다', () => {
  assert.equal(isGuardedMedia('posts/a/b.png'), true);
  assert.equal(isGuardedMedia('folders/a/b.png'), true);
  assert.equal(isGuardedMedia('uploads/old.png'), true);
  assert.equal(isGuardedMedia('profile/me.png'), false);
});
