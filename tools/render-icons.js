// Renders an SVG to PNGs at the given sizes and packs Windows .ico files.
// Run with Electron: electron render-icons.js <svg> <outDir> [<smallSvg>]
// A small SVG, when given, is used below 64 pixels, where detail turns to mush.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const rest = process.argv.slice(process.argv.findIndex((a) => a.endsWith('render-icons.js')) + 1);
const [svgPath, outDir, smallPath = null] = rest;
const SIZES = [16, 20, 22, 24, 30, 32, 36, 40, 44, 48, 50, 60, 64, 70, 96, 128, 150, 192, 256, 300, 512];

function ico(pngs) {
  // ICO files may hold PNG data directly (Vista and later).
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pngs.length, 4);
  let offset = head.length;
  pngs.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, e);
    head.writeUInt8(size >= 256 ? 0 : size, e + 1);
    head.writeUInt8(0, e + 2);
    head.writeUInt8(0, e + 3);
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(data.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...pngs.map((p) => p.data)]);
}

app.whenReady().then(async () => {
  const svg = fs.readFileSync(svgPath);
  const small = smallPath ? fs.readFileSync(smallPath) : svg;
  fs.mkdirSync(outDir, { recursive: true });
  const win = new BrowserWindow({ width: 512, height: 512, show: false, transparent: true, frame: false, webPreferences: { offscreen: true } });
  const made = {};
  for (const size of SIZES) {
    const src = size < 64 ? small : svg;
    const html = `<html><body style="margin:0;background:transparent"><img src="data:image/svg+xml;base64,${src.toString('base64')}" width="${size}" height="${size}"></body></html>`;
    win.setContentSize(Math.max(size, 16), Math.max(size, 16));
    await win.loadURL('data:text/html;base64,' + Buffer.from(html).toString('base64'));
    await new Promise((r) => setTimeout(r, 200));
    const img = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size });
    const data = img.resize({ width: size, height: size, quality: 'best' }).toPNG();
    fs.writeFileSync(path.join(outDir, `icon-${size}.png`), data);
    made[size] = data;
  }
  fs.writeFileSync(path.join(outDir, 'icon.ico'), ico([16, 20, 24, 32, 40, 48, 64, 256].map((size) => ({ size, data: made[size] }))));
  console.log('icons written to', outDir);
  win.destroy();
  app.quit();
});
