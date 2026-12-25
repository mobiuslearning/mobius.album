import * as THREE from 'three';
import type { Album, AlbumPage } from './albums';
import { coverSource } from './media';

const images = new Map<string, HTMLImageElement>();
const textures = new Map<string, THREE.CanvasTexture>();
const grainPatterns = new Map<number, HTMLCanvasElement>();

export function loadImage(src: string): Promise<HTMLImageElement> {
  if (images.has(src)) return Promise.resolve(images.get(src)!);
  return new Promise((resolve, reject) => {
    const image = new Image();
    const timer = setTimeout(() => {
      image.onload = image.onerror = null;
      image.src = '';
      reject(new Error('图片加载超时'));
    }, 15000);
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      clearTimeout(timer);
      images.set(src, image);
      resolve(image);
    };
    image.onerror = () => {
      clearTimeout(timer);
      reject(new Error('图片无法加载，请检查直链和跨域设置'));
    };
    image.src = src;
  });
}

function canvas(w = 840, h = 1120) {
  const el = document.createElement('canvas');
  el.width = w;
  el.height = h;
  return { el, ctx: el.getContext('2d')! };
}

function texture(el: HTMLCanvasElement) {
  const tex = new THREE.CanvasTexture(el);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function crop(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const scale = Math.max(w / img.width, h / img.height);
  const sw = w / scale;
  const sh = h / scale;
  ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
}

/** Fast reusable tileable paper grain overlay instead of per-pixel full-canvas loops. */
function getGrainTile(strength: number): HTMLCanvasElement {
  const cached = grainPatterns.get(strength);
  if (cached) return cached;
  const size = 128;
  const tile = document.createElement('canvas');
  tile.width = size;
  tile.height = size;
  const ctx = tile.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  let seed = 41 + strength * 13;
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (seed * 16807) % 2147483647;
    const v = seed / 2147483647;
    const shade = v > 0.5 ? 255 : 0;
    img.data[i] = shade;
    img.data[i + 1] = shade;
    img.data[i + 2] = shade;
    img.data[i + 3] = Math.round(Math.abs(v - 0.5) * 2 * strength * 2.2);
  }
  ctx.putImageData(img, 0, 0);
  grainPatterns.set(strength, tile);
  return tile;
}

function paperNoise(ctx: CanvasRenderingContext2D, w: number, h: number, strength = 6) {
  const pattern = ctx.createPattern(getGrainTile(strength), 'repeat');
  if (!pattern) return;
  ctx.save();
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

function clothWeave(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.035)';
  ctx.lineWidth = 1;
  for (let y = 0; y < h; y += 4) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.025)';
  for (let x = 0; x < w; x += 5) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  ctx.restore();
}

function fitText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, baseSize: number, fontFamily: string) {
  let size = baseSize;
  ctx.font = `${size}px ${fontFamily}`;
  while (size > 24 && ctx.measureText(text).width > maxWidth) {
    size -= 3;
    ctx.font = `${size}px ${fontFamily}`;
  }
  ctx.fillText(text, x, y, maxWidth);
}

const SERIF = '"Noto Serif SC", "Songti SC", "STSong", Georgia, serif';
const SANS = '"Inter", "PingFang SC", Arial, sans-serif';

export async function coverTexture(album: Album): Promise<THREE.CanvasTexture> {
  const { el, ctx } = canvas(840, 1120);
  const w = el.width;
  const h = el.height;
  ctx.fillStyle = album.color;
  ctx.fillRect(0, 0, w, h);
  clothWeave(ctx, w, h);

  const src = coverSource(album.cover);
  let img: HTMLImageElement | undefined;
  try {
    img = await loadImage(src);
  } catch { /* fallback to typographic cover */ }

  if (album.layout === 'full') {
    if (img) crop(ctx, img, 0, 0, w, h);
    const shade = ctx.createLinearGradient(0, 0, 0, h);
    shade.addColorStop(0, 'rgba(18,16,12,0.52)');
    shade.addColorStop(0.45, 'rgba(18,16,12,0.05)');
    shade.addColorStop(1, 'rgba(18,16,12,0.58)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = album.ink;
    ctx.font = `20px ${SANS}`;
    ctx.fillText(album.date || 'FOLIO EDITION', 60, 92);
    fitText(ctx, album.title, 58, 198, w - 120, 58, SERIF);
    ctx.font = `17px ${SANS}`;
    ctx.fillText(album.subtitle, 60, 246, w - 120);
    ctx.font = `15px ${SANS}`;
    ctx.fillText('A PERSONAL PHOTO JOURNAL', 60, h - 66);
  } else if (album.layout === 'inset') {
    ctx.fillStyle = album.ink;
    ctx.font = `17px ${SANS}`;
    ctx.fillText(`F O L I O   /   ${album.date || 'ARCHIVE'}`, 68, 90);
    fitText(ctx, album.title, 66, 200, w - 132, 58, SERIF);
    ctx.font = `17px ${SANS}`;
    ctx.fillText(album.subtitle, 68, 250, w - 132);
    if (img) {
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.16)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 6;
      crop(ctx, img, 68, 326, w - 136, h - 480);
      ctx.restore();
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(68, 326, w - 136, h - 480);
    }
    ctx.fillStyle = album.ink;
    ctx.font = `16px ${SERIF}`;
    ctx.fillText(album.location || '把沿途的光，收藏成册。', 68, h - 82, w - 240);
    ctx.textAlign = 'right';
    ctx.font = `16px ${SANS}`;
    ctx.fillText(`01 — ${String(album.pages.length).padStart(2, '0')}`, w - 68, h - 82);
    ctx.textAlign = 'left';
  } else if (album.layout === 'split') {
    if (img) crop(ctx, img, 0, 350, w, h - 350);
    ctx.fillStyle = album.ink;
    ctx.font = `18px ${SANS}`;
    ctx.fillText(album.date || 'FOLIO', 58, 72);
    fitText(ctx, album.title, 56, 188, w - 112, 68, SERIF);
    ctx.font = `18px ${SANS}`;
    ctx.fillText(album.subtitle, 58, 252, w - 112);
    ctx.fillStyle = album.color;
    ctx.fillRect(48, h - 96, 170, 44);
    ctx.fillStyle = album.ink;
    ctx.font = `13px ${SANS}`;
    ctx.fillText('S L O W   L I F E', 62, h - 68);
  } else {
    ctx.fillStyle = album.ink;
    ctx.font = `17px ${SANS}`;
    ctx.fillText('THE EVERYDAY ARCHIVE', 66, 84);
    const chars = Array.from(album.title).slice(0, 4);
    ctx.font = `94px ${SERIF}`;
    chars.forEach((letter, i) => ctx.fillText(letter, 68 + (i % 2) * 136, 268 + Math.floor(i / 2) * 124));
    ctx.font = `16px ${SANS}`;
    ctx.fillText(album.subtitle, 68, 510, w - 136);
    if (img) crop(ctx, img, 68, 586, w - 136, 330);
    ctx.fillStyle = album.ink;
    ctx.font = `17px ${SANS}`;
    ctx.fillText(album.date || album.location, 68, h - 80);
    ctx.beginPath();
    ctx.arc(w - 90, h - 90, 20, 0, Math.PI * 2);
    ctx.strokeStyle = album.ink;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  paperNoise(ctx, w, h, 8);
  // Spine crease & subtle edge sheen
  const spine = ctx.createLinearGradient(0, 0, 42, 0);
  spine.addColorStop(0, 'rgba(0,0,0,0.22)');
  spine.addColorStop(0.28, 'rgba(255,255,255,0.12)');
  spine.addColorStop(0.52, 'rgba(0,0,0,0.12)');
  spine.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = spine;
  ctx.fillRect(0, 0, 42, h);

  return texture(el);
}

export async function pageTexture(page?: AlbumPage, index = 0): Promise<THREE.CanvasTexture> {
  const isLeft = index % 2 === 0;
  const key = page ? `${page.poster || page.src}-${index}-${page.type}` : `blank-${index}`;
  if (textures.has(key)) return textures.get(key)!;

  const { el, ctx } = canvas(840, 1120);
  const w = el.width;
  const h = el.height;
  ctx.fillStyle = '#f6f3ea';
  ctx.fillRect(0, 0, w, h);

  if (page) {
    try {
      const img = await loadImage(page.type === 'video' ? (page.poster || '/media/video-cover.svg') : page.src);
      const landscape = img.width > img.height;
      const area = landscape
        ? { x: 48, y: 245, w: w - 96, h: 560 }
        : { x: 54, y: 74, w: w - 108, h: h - 185 };

      // Delicate photo print shadow & paper border
      ctx.save();
      ctx.shadowColor = 'rgba(42,36,24,0.12)';
      ctx.shadowBlur = 16;
      ctx.shadowOffsetY = 5;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(area.x - 4, area.y - 4, area.w + 8, area.h + 8);
      ctx.restore();

      crop(ctx, img, area.x, area.y, area.w, area.h);

      if (page.type === 'video') {
        ctx.fillStyle = 'rgba(248,245,230,0.88)';
        ctx.beginPath();
        ctx.arc(w / 2, area.y + area.h / 2, 36, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#4f5e45';
        ctx.beginPath();
        ctx.moveTo(w / 2 - 8, area.y + area.h / 2 - 14);
        ctx.lineTo(w / 2 + 16, area.y + area.h / 2);
        ctx.lineTo(w / 2 - 8, area.y + area.h / 2 + 14);
        ctx.fill();
        ctx.font = `13px ${SANS}`;
        ctx.fillStyle = '#7b806b';
        ctx.textAlign = 'center';
        ctx.fillText('A MOMENT IN MOTION', w / 2, area.y + area.h + 52);
      }
    } catch {
      ctx.fillStyle = '#8b927c';
      ctx.font = `26px ${SERIF}`;
      ctx.textAlign = 'center';
      ctx.fillText('画面暂时无法加载', w / 2, h / 2);
      ctx.font = `16px ${SANS}`;
      ctx.fillText('请检查媒体地址或跨域设置', w / 2, h / 2 + 42);
    }
  } else {
    // Subtle colophon mark on blank last page
    ctx.strokeStyle = 'rgba(130,136,116,0.28)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(w / 2 - 24, h / 2);
    ctx.lineTo(w / 2 + 24, h / 2);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#a0a390';
    ctx.font = `13px ${SANS}`;
    ctx.fillText('F O L I O', w / 2, h / 2 + 32);
  }

  // Page number at bottom
  ctx.textAlign = 'center';
  ctx.fillStyle = '#929583';
  ctx.font = `14px ${SANS}`;
  ctx.fillText(String(index + 1).padStart(2, '0'), w / 2, h - 38);

  paperNoise(ctx, w, h, 3);

  // Realistic inner book gutter shadow along the spine side
  const gutter = isLeft
    ? ctx.createLinearGradient(w - 72, 0, w, 0)
    : ctx.createLinearGradient(0, 0, 72, 0);
  if (isLeft) {
    gutter.addColorStop(0, 'rgba(42,35,24,0)');
    gutter.addColorStop(0.65, 'rgba(42,35,24,0.045)');
    gutter.addColorStop(1, 'rgba(42,35,24,0.17)');
    ctx.fillStyle = gutter;
    ctx.fillRect(w - 72, 0, 72, h);
  } else {
    gutter.addColorStop(0, 'rgba(42,35,24,0.17)');
    gutter.addColorStop(0.35, 'rgba(42,35,24,0.045)');
    gutter.addColorStop(1, 'rgba(42,35,24,0)');
    ctx.fillStyle = gutter;
    ctx.fillRect(0, 0, 72, h);
  }

  const tex = texture(el);
  textures.set(key, tex);
  return tex;
}

export function woodTexture() {
  const { el, ctx } = canvas(1024, 1024);
  const w = el.width;
  const h = el.height;
  ctx.fillStyle = '#d7c8ad';
  ctx.fillRect(0, 0, w, h);
  let seed = 193;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < 19000; i++) {
    const y = random() * h;
    const x = random() * w;
    ctx.strokeStyle = random() > 0.46
      ? `rgba(111,89,58,${random() * 0.045})`
      : `rgba(255,247,222,${random() * 0.14})`;
    ctx.lineWidth = random() * 1.3 + 0.3;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x + 40, y + random() * 3, x + 100, y - random() * 3, x + 40 + random() * 350, y + random() * 2);
    ctx.stroke();
  }
  [0, 512].forEach(y => {
    ctx.fillStyle = '#61574316';
    ctx.fillRect(0, y, w, 1);
    ctx.fillStyle = '#ffffef35';
    ctx.fillRect(0, y + 1, w, 1);
  });
  paperNoise(ctx, w, h, 3);
  const tex = texture(el);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(200, 200);
  return tex;
}

export function pageEdgesTexture() {
  const { el, ctx } = canvas(64, 128);
  ctx.fillStyle = '#e7e3d4';
  ctx.fillRect(0, 0, 64, 128);
  for (let y = 0; y < 128; y += 4) {
    ctx.fillStyle = y % 12 === 0 ? '#c5c2b3' : '#d8d4c5';
    ctx.fillRect(0, y, 64, 1);
  }
  return texture(el);
}
