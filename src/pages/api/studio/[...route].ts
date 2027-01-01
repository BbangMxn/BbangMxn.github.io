// 글 관리 API — 로그인 확인은 middleware 가 먼저 함
//   PUT    /api/studio/profile/              프로필
//   PUT    /api/studio/career/               경력 목록 전체
//   GET    /api/studio/posts/                탐색기 목록 (글 + 폴더)
//   POST   /api/studio/posts/                빈 새 글 만들기 (비공개 · 임시 주소)
//   GET    /api/studio/posts/<id>/           글 열기 (임시본이 있으면 임시본)
//   PUT    /api/studio/posts/<id>/draft/     자동 저장 (임시본 한 줄, HTML 변환 없음)
//   DELETE /api/studio/posts/<id>/draft/     임시본 버리기
//   PUT    /api/studio/posts/<id>/           반영 (HTML 로 바꿔 사이트에 적용, 임시본 지움)
//   DELETE /api/studio/posts/<id>/           글 지우기
//   GET    /api/studio/folders/<id>/         폴더 · 프로젝트 정보 (#00)
//   POST   /api/studio/folders/              새 폴더        PUT · DELETE /api/studio/folders/<id>/
//   POST   /api/studio/upload/               파일 → R2 (form-data: file, prefix)
//   POST   /api/studio/preview/              마크다운 → 사이트와 같은 HTML
import type { APIRoute } from 'astro';
import * as S from '../../../lib/studio';
import { loadVault } from '../../../lib/vault';

const send = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

export const ALL: APIRoute = async ({ request, params, url }) => {
  // 다른 사이트에서 보낸 요청 막기 (로그인 쿠키를 빌려 쓰는 공격)
  const origin = request.headers.get('origin');
  if (request.method !== 'GET' && (!origin || origin !== url.origin)) return send({ error: '허용되지 않은 요청' }, 403);

  const [what, idPart, sub] = (params.route ?? '').split('/').filter(Boolean);
  const id = idPart ? Number(idPart) : null;
  if (idPart && !Number.isInteger(id)) return send({ error: '없음' }, 404);
  const body = async () => {
    if (!request.headers.get('content-type')?.startsWith('application/json')) throw new S.Bad('JSON 으로 보내 주세요');
    return request.json() as Promise<any>;
  };

  try {
    switch (`${request.method} ${what}${id != null ? '/:id' : ''}${sub ? '/' + sub : ''}`) {
      case 'PUT profile': await S.saveProfile(await body()); return send({ ok: true });
      case 'PUT career': await S.saveCareer(await body()); return send({ ok: true });
      case 'GET posts': {
        const [posts, folders] = await Promise.all([S.listPosts(), S.listFolders()]);
        return send({ posts, folders });
      }
      case 'POST posts': return send(await S.createPost(await body()));
      case 'GET posts/:id': {
        const p = await S.getPost(id!);
        return p ? send(p) : send({ error: '없는 글입니다' }, 404);
      }
      case 'PUT posts/:id/draft': return send(await S.saveDraft(id!, await body()));
      case 'DELETE posts/:id/draft': await S.dropDraft(id!); return send({ ok: true });
      case 'PUT posts/:id': return send(await S.savePost(id, await body()));
      case 'DELETE posts/:id': await S.deletePost(id!); return send({ ok: true });
      case 'GET folders/:id': {
        const fo = await S.getFolder(id!);
        return fo ? send(fo) : send({ error: '없는 폴더입니다' }, 404);
      }
      case 'POST folders': return send(await S.saveFolder(null, await body()));
      case 'PUT folders/:id': return send(await S.saveFolder(id, await body()));
      case 'DELETE folders/:id': await S.deleteFolder(id!); return send({ ok: true });
      case 'POST upload': {
        const form = await request.formData();
        const file = form.get('file');
        if (!(file instanceof File)) throw new S.Bad('파일이 없습니다');
        return send(await S.upload(file, String(form.get('prefix') ?? 'files')));
      }
      case 'POST preview': {
        const { md, folder } = await body();
        const [r, v] = await Promise.all([S.preview(md, folder), loadVault('ko', true)]);
        return send({ html: v.resolve(r.html) });   // [[글 링크]] 도 사이트처럼 연결
      }
      default: return send({ error: '없는 요청' }, 404);
    }
  } catch (e) {
    if (e instanceof S.Bad) return send({ error: e.message }, 400);
    console.error(e);
    return send({ error: '서버 오류 — 잠시 뒤 다시 해 주세요' }, 500);
  }
};
