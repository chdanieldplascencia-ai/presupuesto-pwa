// Genera los PNG de la PWA a partir de public/icon.svg (usa el Chromium de Playwright).
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright'); // require respeta NODE_PATH
import fs from 'node:fs';
const svg = fs.readFileSync(new URL('../public/icon.svg', import.meta.url), 'utf8');
const b = await chromium.launch();
const p = await b.newPage();
const hacer = async (nombre, tam, maskable) => {
  await p.setViewportSize({ width: tam, height: tam });
  // Maskable: el sistema recorta en círculo, así que el dibujo va al 80 % sobre fondo lleno.
  const html = maskable
    ? `<body style="margin:0;background:#1f5c48;display:grid;place-items:center;height:${tam}px"><div style="width:${tam * 0.8}px;height:${tam * 0.8}px">${svg.replace('<svg', '<svg width="100%" height="100%"')}</div></body>`
    : `<body style="margin:0">${svg.replace('<svg', `<svg width="${tam}" height="${tam}"`)}</body>`;
  await p.setContent(html);
  await p.screenshot({ path: `public/${nombre}`, omitBackground: !maskable });
};
await hacer('pwa-192.png', 192);
await hacer('pwa-512.png', 512);
await hacer('pwa-maskable-512.png', 512, true);
await hacer('apple-touch-icon.png', 180, true);
await b.close();
