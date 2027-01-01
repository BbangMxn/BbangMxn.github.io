// 로고 만들기: node scripts/logo.mjs
// 굵은 B 에 빵 칼집 두 줄. 모양은 여기 숫자로만 정하고, 나머지 파일은 모두 여기서 나온다
//   src/lib/logo.mjs(사이트) · public/favicon.svg(탭) · public/apple-touch-icon.png · public/icon-512.png(홈 화면)
import { writeFile } from 'node:fs/promises';
import sharp from 'sharp';

// 64 격자. 아래 배가 위보다 5 넓고 1 높음 — 눈에는 위아래가 같아 보임
const L = 8, T = 4, BOT = 60, CORNER = 7;      // 왼쪽 · 위 · 아래 · 왼쪽 모서리 둥글기
const TOP = { r: 14, right: 51 }, LOW = { r: 15, right: 56 };
const NECK = 1.6;                              // 두 배가 만나는 홈의 둥글기
const CUT = { w: 6.4, angle: -32 };            // 칼집 굵기 · 기울기
const n = (v) => String(+v.toFixed(2));
const p = (x, y) => `${n(x)} ${n(y)}`;

/** 두 원의 교점 가운데 오른쪽 */
function meet([x1, y1], r1, [x2, y2], r2) {
  const d = Math.hypot(x2 - x1, y2 - y1), a = (r1 * r1 - r2 * r2 + d * d) / (2 * d), h = Math.sqrt(r1 * r1 - a * a);
  const mx = x1 + (a * (x2 - x1)) / d, my = y1 + (a * (y2 - y1)) / d;
  const dx = (h * (y2 - y1)) / d, dy = (h * (x2 - x1)) / d;
  return dx > 0 ? [mx + dx, my - dy] : [mx - dx, my + dy];
}
const toward = ([x, y], [tx, ty], d) => { const k = d / Math.hypot(tx - x, ty - y); return [x + (tx - x) * k, y + (ty - y) * k]; };

const c1 = [TOP.right - TOP.r, T + TOP.r], c2 = [LOW.right - LOW.r, BOT - LOW.r];
const neck = meet(c1, TOP.r + NECK, c2, LOW.r + NECK);
const a = toward(c1, neck, TOP.r), b = toward(c2, neck, LOW.r);
const body = `M${p(L + CORNER, T)}H${n(c1[0])}A${TOP.r} ${TOP.r} 0 0 1 ${p(...a)}A${NECK} ${NECK} 0 0 0 ${p(...b)}A${LOW.r} ${LOW.r} 0 0 1 ${p(c2[0], BOT)}H${L + CORNER}A${CORNER} ${CORNER} 0 0 1 ${p(L, BOT - CORNER)}V${T + CORNER}A${CORNER} ${CORNER} 0 0 1 ${p(L + CORNER, T)}Z`;

/** 가운데 (x, y) 를 지나는 길이 len 의 칼집 — 구멍이라 어떤 바탕에서도 비침 */
function cut(x, y, len) {
  const t = (CUT.angle * Math.PI) / 180, r = CUT.w / 2, ux = Math.cos(t), uy = Math.sin(t), k = len / 2 - r;
  const s = [x - ux * k, y - uy * k], e = [x + ux * k, y + uy * k], nx = -uy * r, ny = ux * r;
  return `M${p(s[0] + nx, s[1] + ny)}A${n(r)} ${n(r)} 0 0 1 ${p(s[0] - nx, s[1] - ny)}L${p(e[0] - nx, e[1] - ny)}A${n(r)} ${n(r)} 0 0 1 ${p(e[0] + nx, e[1] + ny)}Z`;
}
const d = body + cut(30.5, c1[1], 21) + cut(32.5, c2[1] - .5, 25);

await writeFile('src/lib/logo.mjs', `// scripts/logo.mjs 가 만든 파일 — 직접 고치지 않음\nexport const LOGO_PATH = '${d}';\n`);
await writeFile('public/favicon.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><style>path{fill:#C2410C}@media(prefers-color-scheme:dark){path{fill:#F07A4A}}</style><path fill-rule="evenodd" d="${d}"/></svg>\n`);
// 홈 화면 아이콘: 기기가 모서리를 깎으므로 네모를 꽉 채움
const tile = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path fill="#F07A4A" d="M0 0H64V64H0Z"/><path fill-rule="evenodd" transform="translate(10.56 10.56) scale(.67)" d="${d}"/></svg>`;
for (const [file, size] of [['apple-touch-icon.png', 180], ['icon-512.png', 512]])
  await sharp(Buffer.from(tile), { density: 1200 }).resize(size, size).png({ compressionLevel: 9 }).toFile(`public/${file}`);
console.log(d.length + '자');
