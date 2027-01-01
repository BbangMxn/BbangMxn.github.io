import test from 'node:test';
import assert from 'node:assert/strict';
import { docNumber, inReadingOrder } from '../src/lib/order.mjs';

const key = (p) => p;
const order = (list) => inReadingOrder(list, key).map((r) => r.item.title);

test('제목 앞의 번호를 읽는다', () => {
  assert.deepEqual(docNumber('05.2.1 prankster-web'), { no: '05.2.1', parts: [5, 2, 1], rest: 'prankster-web' });
  assert.deepEqual(docNumber('06. Deploy 배포 방식'), { no: '06', parts: [6], rest: 'Deploy 배포 방식' });
  for (const t of ['2026 회고', '브랜드 설계', '3D 프린터', '07', '', null]) assert.equal(docNumber(t), null, String(t));
});

test('번호가 있는 폴더는 날짜와 상관없이 번호 순서다', () => {
  const list = ['10.10 가', '10.2 나', '00. 지도', '04.1 다', '05. 라', '04. 마'].map((title, i) => ({ id: i + 1, title, date: '2027-01-01' }));
  assert.deepEqual(order(list), ['00. 지도', '04. 마', '04.1 다', '05. 라', '10.2 나', '10.10 가']);
  const first = inReadingOrder(list, key)[0];
  assert.equal(first.no, '00'); assert.equal(first.title, '지도');
});

test('번호가 없는 글은 앞 날짜의 글 바로 뒤에 놓고 번호를 비운다', () => {
  const list = [
    { id: 1, title: '01. 기획', date: '2026-09-02' }, { id: 2, title: '브랜드 설계', date: '2026-09-18' },
    { id: 3, title: '03. 제품', date: '2026-10-11' }, { id: 4, title: '01.1 부록', date: '2027-01-01' }
  ];
  assert.deepEqual(order(list), ['01. 기획', '브랜드 설계', '01.1 부록', '03. 제품']);
  assert.equal(inReadingOrder(list, key)[1].no, '');
});

test('번호가 절반이 안 되면 지금처럼 날짜 순서다', () => {
  const list = [{ id: 2, title: '1. 둘째', date: '2026-01-02' }, { id: 3, title: '셋째', date: '2026-01-02' }, { id: 1, title: '첫째', date: '2026-01-01' }];
  const r = inReadingOrder(list, key);
  assert.deepEqual(r.map((x) => [x.no, x.title]), [['#01', '첫째'], ['#02', '1. 둘째'], ['#03', '셋째']]);
});

test('딸린 글은 상위 글이 있을 때만 들여쓰고, 첫 번호가 바뀌면 새 장이다', () => {
  const list = ['04. 데이터', '04.1 가', '05.1 나', '05.1.1 다', '05.1.2 라', '10.1 마'].map((title, i) => ({ id: i + 1, title, date: '2027-01-01' }));
  assert.deepEqual(inReadingOrder(list, key).map((r) => [r.no, r.depth, r.chapter]), [
    ['04', 0, false], ['04.1', 1, false], ['05.1', 0, true], ['05.1.1', 1, false], ['05.1.2', 1, false], ['10.1', 0, true]
  ]);
});
