import type { Album, AlbumPage } from './albums';
import { albumToMarkdown } from './markdown-export';
import { coverSource } from './media';
import { FolioScene, type Ambience } from './scene';
import { saveAlbum, loadAlbums, deleteAlbum } from './storage';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const projectAlbums = JSON.parse($('album-data').textContent || '[]') as Album[];
const allAlbums = [...projectAlbums];

let scene: FolioScene | null = null;
let active: Album | null = null;
let spread = 0;
let currentVideos: HTMLVideoElement[] = [];
let soundEnabled = false;
let audio: AudioContext | undefined;
let filter = '全部';
let searchQuery = '';
let toastTimer: ReturnType<typeof setTimeout>;
let slideshowTimer: ReturnType<typeof setInterval> | null = null;
let openingElement: HTMLElement | null = null;
let fallback = false;
let lightboxIndex = -1;
let selectedInk = '#f8f2df';

type DraftItem = { file: File; thumbUrl: string; caption: string };
let draftItems: DraftItem[] = [];

const show = (el: HTMLElement, yes = true) => el.classList.toggle('hidden', !yes);
const pad = (n: number) => String(n).padStart(2, '0');

function toast(message: string) {
  $('toast').textContent = message;
  show($('toast'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => show($('toast'), false), 3600);
}

function contrastInk(hex: string): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? '#363d31' : '#f8f2df';
}

function applyAmbience(mode: Ambience, instant = false) {
  document.documentElement.dataset.ambience = mode;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', mode === 'evening' ? '#1f1c18' : '#ede7dc');
  const btn = $('ambience');
  btn.setAttribute('aria-pressed', String(mode === 'evening'));
  btn.setAttribute('aria-label', mode === 'evening' ? '切换为日间暖阳' : '切换为暮色灯影');
  scene?.setAmbience(mode, instant);
  try {
    localStorage.setItem('folio-ambience', mode);
  } catch { /* ignore storage errors */ }
}

function rustle() {
  if (!soundEnabled) return;
  try {
    audio ??= new AudioContext();
    void audio.resume();
    const buffer = audio.createBuffer(1, audio.sampleRate * 0.32, audio.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.sin((i / data.length) * Math.PI) * 0.18;
    }
    const source = audio.createBufferSource();
    source.buffer = buffer;
    const f = audio.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 1600;
    f.Q.value = 0.6;
    const gain = audio.createGain();
    gain.gain.value = 0.26;
    source.connect(f);
    f.connect(gain);
    gain.connect(audio.destination);
    source.start();
  } catch {
    toast('当前浏览器暂不支持翻页音效。');
  }
}

/* URL Hash Deep Linking */
function parseHash(): { albumId?: string; spread?: number } {
  const hash = location.hash.replace(/^#/, '');
  if (!hash) return {};
  const params = new URLSearchParams(hash);
  const albumId = params.get('album') || undefined;
  const spreadRaw = params.get('spread');
  const spreadNum = spreadRaw !== null ? Number.parseInt(spreadRaw, 10) : undefined;
  return {
    albumId,
    spread: Number.isFinite(spreadNum) && (spreadNum as number) >= 0 ? spreadNum : undefined,
  };
}

function syncHash(album: Album | null, spreadIndex = 0) {
  const base = `${location.pathname}${location.search}`;
  if (!album) {
    if (location.hash) history.replaceState(null, '', base);
    return;
  }
  const nextHash = spreadIndex > 0
    ? `#album=${encodeURIComponent(album.id)}&spread=${spreadIndex}`
    : `#album=${encodeURIComponent(album.id)}`;
  if (location.hash !== nextHash) {
    history.replaceState(null, '', `${base}${nextHash}`);
  }
}

/* Slideshow */
function stopSlideshow(silent = true) {
  if (!slideshowTimer) return;
  clearInterval(slideshowTimer);
  slideshowTimer = null;
  const btn = $('slideshow');
  btn.classList.remove('is-active');
  btn.setAttribute('aria-pressed', 'false');
  btn.setAttribute('aria-label', '开启自动翻阅');
  show(btn.querySelector('.icon-play')!, true);
  show(btn.querySelector('.icon-pause')!, false);
  if (!silent) toast('自动翻阅已暂停');
}

function toggleSlideshow() {
  if (!active) return;
  if (slideshowTimer) {
    stopSlideshow(false);
    return;
  }
  const totalSpreads = Math.ceil(active.pages.length / 2);
  if (totalSpreads <= 1) {
    toast('这本画册只有一跨页。');
    return;
  }
  if (spread >= totalSpreads - 1) {
    void jumpToSpread(0);
  }
  const btn = $('slideshow');
  btn.classList.add('is-active');
  btn.setAttribute('aria-pressed', 'true');
  btn.setAttribute('aria-label', '暂停自动翻阅');
  show(btn.querySelector('.icon-play')!, false);
  show(btn.querySelector('.icon-pause')!, true);
  toast('已开启自动翻阅，每 5 秒轻翻一页');
  slideshowTimer = setInterval(() => {
    if (!active || lightboxIndex >= 0) return;
    if (currentVideos.some(v => !v.paused)) return;
    const maxSpread = Math.ceil(active.pages.length / 2) - 1;
    if (spread >= maxSpread) {
      stopSlideshow(true);
      toast('已翻阅至最后一页');
      return;
    }
    turn(1, false);
  }, 5000);
}

/* Spread Dots */
function renderSpreadDots(totalPages: number, currentSpread: number) {
  const container = $('spread-dots');
  const count = Math.ceil(totalPages / 2);
  container.replaceChildren();
  if (count <= 1) return;
  for (let i = 0; i < count; i++) {
    const dot = document.createElement('button');
    dot.className = `spread-dot${i === currentSpread ? ' active' : ''}`;
    dot.setAttribute('role', 'tab');
    dot.setAttribute('aria-selected', String(i === currentSpread));
    dot.setAttribute('aria-label', `跳至第 ${i * 2 + 1} 页`);
    dot.addEventListener('click', () => {
      stopSlideshow(true);
      void jumpToSpread(i);
    });
    container.append(dot);
  }
}

async function jumpToSpread(index: number) {
  if (!active) return;
  if (scene) await scene.jumpToSpread(index);
  else renderFallback(active, index);
}

/* Lightbox */
function openLightbox(pageIdx?: number) {
  if (!active || !active.pages.length) return;
  stopSlideshow(true);
  currentVideos.forEach(v => v.pause());
  lightboxIndex = Math.max(0, Math.min(pageIdx ?? spread * 2, active.pages.length - 1));
  renderLightbox();
  show($('lightbox'), true);
  $('lightbox-close').focus({ preventScroll: true });
}

function closeLightbox() {
  if (lightboxIndex < 0) return;
  const media = $('lightbox-media');
  media.querySelectorAll('video').forEach(v => v.pause());
  media.replaceChildren();
  lightboxIndex = -1;
  show($('lightbox'), false);
}

function renderLightbox() {
  if (!active || lightboxIndex < 0) return;
  const page = active.pages[lightboxIndex];
  $('lightbox-title').textContent = active.title;
  $('lightbox-counter').textContent = `${pad(lightboxIndex + 1)} / ${pad(active.pages.length)}`;
  $('lightbox-caption').textContent = page.caption || '';
  $<HTMLButtonElement>('lightbox-prev').disabled = lightboxIndex === 0;
  $<HTMLButtonElement>('lightbox-next').disabled = lightboxIndex >= active.pages.length - 1;

  const container = $('lightbox-media');
  container.querySelectorAll('video').forEach(v => v.pause());
  container.replaceChildren();
  if (page.type === 'video') {
    const video = document.createElement('video');
    video.src = page.src;
    if (page.poster) video.poster = page.poster;
    video.controls = true;
    video.playsInline = true;
    video.autoplay = true;
    container.append(video);
  } else {
    const img = document.createElement('img');
    img.src = page.src;
    img.alt = page.caption || `${active.title} 第 ${lightboxIndex + 1} 页`;
    container.append(img);
  }
}

/* Reader State */
function updateReader(album: Album | null) {
  if (album) {
    openingElement = document.activeElement as HTMLElement;
  } else {
    stopSlideshow(true);
    closeLightbox();
  }
  active = album;
  document.body.classList.toggle('is-reading', !!album);
  show($('reader'), !!album);
  show($('catalog'), false);
  $('catalog-toggle').setAttribute('aria-expanded', 'false');
  ['intro', 'filters', 'desk-footer'].forEach(id => {
    $(id).inert = !!album;
    $(id).setAttribute('aria-hidden', String(!!album));
  });
  if (fallback) show($('webgl-fallback'), !album);
  if (album) {
    $('reader-title').textContent = album.title;
    $('reader-meta').textContent = [album.date, album.location].filter(Boolean).join('  /  ');
    const startSpread = scene ? scene.spread : 0;
    updateSpread(startSpread, album.pages.length, album.pages.slice(startSpread * 2, startSpread * 2 + 2));
    $('announcer').textContent = `已翻开《${album.title}》`;
    $('back').focus({ preventScroll: true });
  } else {
    currentVideos.forEach(v => v.pause());
    currentVideos = [];
    show($('video-controls'), false);
    syncHash(null);
    $('announcer').textContent = '已回到桌面';
    if (openingElement?.closest('#catalog')) $('catalog-toggle').focus({ preventScroll: true });
    else if (openingElement && openingElement !== document.body) openingElement.focus({ preventScroll: true });
  }
}

function updateSpread(index: number, total: number, pages: AlbumPage[]) {
  spread = index;
  const first = index * 2 + 1;
  const last = Math.min(index * 2 + 2, total);
  $('page-current').textContent = first === last ? pad(first) : `${pad(first)} — ${pad(last)}`;
  $('page-total').textContent = pad(total);
  $('left-caption').textContent = pages[0]?.caption || '';
  $('right-caption').textContent = pages[1]?.caption || '';
  $<HTMLButtonElement>('prev-page').disabled = index === 0;
  $<HTMLButtonElement>('next-page').disabled = index >= Math.ceil(total / 2) - 1;
  renderSpreadDots(total, index);
  if (active) syncHash(active, index);
  $('announcer').textContent = `${active?.title}，第 ${first} 至 ${last} 页`;
}

function updateVideos(videos: HTMLVideoElement[]) {
  currentVideos = videos;
  show($('video-controls'), videos.length > 0);
  $('play-video').querySelector('span')!.textContent = '播放本页影像';
  $('video-mute').textContent = '声音关闭';
  videos.forEach(v => {
    v.addEventListener('pause', () => {
      if (currentVideos.includes(v)) $('play-video').querySelector('span')!.textContent = '继续播放';
    });
    v.addEventListener('playing', () => {
      $('play-video').querySelector('span')!.textContent = '暂停影像';
    });
  });
}

/* Catalog + Search + Export + Delete */
function downloadMarkdown(album: Album) {
  const md = albumToMarkdown(album);
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${album.id.replace(/[^a-z0-9_-]/gi, '-') || 'album'}.md`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(`已导出《${album.title}》的 Markdown 文件`);
}

async function removeLocalAlbum(album: Album) {
  if (!confirm(`确定要从本机删除画册《${album.title}》吗？删除后无法恢复。`)) return;
  try {
    await deleteAlbum(album.id);
    const idx = allAlbums.findIndex(a => a.id === album.id);
    if (idx !== -1) allAlbums.splice(idx, 1);
    scene?.removeAlbum(album.id);
    album.pages.forEach(p => {
      if (p.src.startsWith('blob:')) URL.revokeObjectURL(p.src);
      if (p.poster?.startsWith('blob:')) URL.revokeObjectURL(p.poster);
    });
    makeCatalog();
    toast(`已删除本地画册《${album.title}》`);
  } catch (err) {
    console.error('Failed to delete local album', err);
    toast('删除失败，请重试。');
  }
}

function makeCatalog() {
  const list = $('catalog-list');
  list.replaceChildren();
  const q = searchQuery.trim().toLowerCase();
  const filtered = allAlbums.filter(a => {
    if (filter !== '全部' && a.category !== filter) return false;
    if (!q) return true;
    const hay = [
      a.title,
      a.subtitle,
      a.location,
      a.date,
      a.category,
      ...a.pages.map(p => p.caption || ''),
    ].join(' ').toLowerCase();
    return hay.includes(q);
  });

  if (!filtered.length) {
    const empty = document.createElement('div');
    empty.className = 'catalog-empty';
    empty.textContent = q ? `没有找到包含「${searchQuery.trim()}」的画册` : '这个分类下还没有画册';
    list.append(empty);
  } else {
    filtered.forEach(album => {
      const row = document.createElement('div');
      row.className = 'catalog-row';

      const button = document.createElement('button');
      button.className = 'catalog-item';
      button.setAttribute('aria-label', `翻开${album.title}`);

      const image = document.createElement('img');
      image.className = 'catalog-cover';
      image.alt = '';
      image.src = coverSource(album.cover);
      image.style.background = album.color;

      const info = document.createElement('span');
      info.style.minWidth = '0';
      const titleWrap = document.createElement('div');
      titleWrap.className = 'catalog-item-title-wrap';
      const name = document.createElement('span');
      name.className = 'catalog-item-title';
      name.textContent = album.title;
      titleWrap.append(name);
      if (album.isLocal) {
        const badge = document.createElement('span');
        badge.className = 'local-badge';
        badge.textContent = '本地';
        titleWrap.append(badge);
      }

      const meta = document.createElement('div');
      meta.className = 'catalog-item-subtitle';
      meta.textContent = `${album.category} · ${album.pages.length} 页${album.date ? ` · ${album.date}` : ''}`;
      info.append(titleWrap, meta);

      button.append(image, info);
      button.addEventListener('click', () => openAlbum(album.id));

      const actions = document.createElement('div');
      actions.className = 'catalog-actions';

      const exportBtn = document.createElement('button');
      exportBtn.className = 'catalog-action-btn';
      exportBtn.title = '导出为 Markdown 画册文件';
      exportBtn.textContent = '.md';
      exportBtn.addEventListener('click', e => {
        e.stopPropagation();
        downloadMarkdown(album);
      });
      actions.append(exportBtn);

      if (album.isLocal) {
        const delBtn = document.createElement('button');
        delBtn.className = 'catalog-action-btn danger';
        delBtn.title = '删除本地画册';
        delBtn.textContent = '删除';
        delBtn.addEventListener('click', e => {
          e.stopPropagation();
          void removeLocalAlbum(album);
        });
        actions.append(delBtn);
      }

      row.append(button, actions);
      list.append(row);
    });
  }

  $('album-total').textContent = `${allAlbums.length} 本画册`;
  $('filters').querySelector('.filter span')!.textContent = String(allAlbums.length);
}

function openAlbum(id: string, initialSpread = 0) {
  if (active) return;
  if (scene) {
    void scene.open(id, initialSpread);
  } else if (fallback) {
    const a = allAlbums.find(x => x.id === id);
    if (a) {
      updateReader(a);
      renderFallback(a, initialSpread);
    }
  }
}

function renderFallback(album: Album, index: number) {
  document.getElementById('flat-reader')?.remove();
  const wrapper = document.createElement('div');
  wrapper.id = 'flat-reader';
  wrapper.className = 'flat-reader';
  const videos: HTMLVideoElement[] = [];
  const pages = album.pages.slice(index * 2, index * 2 + 2);
  pages.forEach(p => {
    let media: HTMLVideoElement | HTMLImageElement;
    if (p.type === 'video') {
      media = document.createElement('video');
      media.src = p.src;
      media.poster = p.poster || '';
      media.controls = true;
      media.playsInline = true;
      videos.push(media);
    } else {
      media = document.createElement('img');
      media.src = p.src;
      media.alt = p.caption || album.title;
    }
    wrapper.append(media);
  });
  $('scene').append(wrapper);
  updateVideos(videos);
  updateSpread(index, album.pages.length, pages);
}

function turn(direction: number, cancelSlideshow = true) {
  if (cancelSlideshow) stopSlideshow(true);
  if (scene) void scene.turn(direction);
  else if (active) {
    const index = spread + direction;
    if (index >= 0 && index < Math.ceil(active.pages.length / 2)) renderFallback(active, index);
  }
}

function closeReader() {
  stopSlideshow(true);
  closeLightbox();
  if (scene) scene.close();
  else {
    updateReader(null);
    document.getElementById('flat-reader')?.remove();
  }
}

function toggleCatalog(focusSearch = false) {
  const opening = $('catalog').classList.contains('hidden');
  show($('catalog'), opening);
  $('catalog-toggle').setAttribute('aria-expanded', String(opening));
  if (opening) {
    if (focusSearch) $('catalog-search').focus();
    else $('catalog-close').focus();
  }
}

/* Boot */
async function boot() {
  let initialAmbience: Ambience = 'day';
  try {
    const saved = localStorage.getItem('folio-ambience');
    if (saved === 'evening' || saved === 'day') initialAmbience = saved;
  } catch { /* ignore */ }
  applyAmbience(initialAmbience, true);

  try {
    allAlbums.push(...await loadAlbums());
  } catch { /* Browsers that block storage can still browse the demo collection. */ }
  makeCatalog();

  try {
    scene = new FolioScene($('scene'));
    scene.setAmbience(initialAmbience, true);
    scene.onRead = updateReader;
    scene.onSpread = updateSpread;
    scene.onVideo = updateVideos;
    scene.onRustle = rustle;
    scene.onZoom = zoom => {
      $('zoom-level').textContent = `${Math.round(zoom * 100)}%`;
      $('intro').classList.toggle('is-faded', zoom > 1.35);
    };
    scene.onPan = offset => {
      $('intro').classList.toggle('is-faded', offset > 1.8 || (scene?.zoom ?? 1) > 1.35);
    };
    scene.onHover = (album, x, y) => {
      const label = $('hover-label');
      label.replaceChildren();
      if (!album) {
        label.style.opacity = '0';
        return;
      }
      const head = document.createElement('div');
      head.className = 'hover-head';
      const dot = document.createElement('span');
      dot.className = 'hover-dot';
      dot.style.background = album.color;
      head.append(dot, document.createTextNode(album.title));

      const small = document.createElement('small');
      small.textContent = `${album.category} · ${album.pages.length} 页${album.date ? ` · ${album.date}` : ''} · 点击翻阅 ↗`;
      label.append(head, small);
      label.style.left = `${Math.max(120, Math.min(innerWidth - 120, x))}px`;
      label.style.top = `${Math.min(innerHeight - 90, y + 14)}px`;
      label.style.opacity = '1';
    };

    let loaded = 0;
    await Promise.all(allAlbums.map(async album => {
      await scene!.addAlbum(album);
      $('load-progress').textContent = `${Math.round((++loaded / allAlbums.length) * 100)}%`;
    }));
    scene.reset();
  } catch (error) {
    console.error('Unable to initialize the 3D desktop', error);
    scene?.dispose();
    scene = null;
    fallback = true;
    show($('webgl-fallback'));
    toast('3D 暂不可用，你仍可从目录浏览照片与视频。');
  }

  $('loading').style.opacity = '0';
  setTimeout(() => show($('loading'), false), 650);

  // Open deep-linked album if present in URL hash
  const deep = parseHash();
  if (deep.albumId && allAlbums.some(a => a.id === deep.albumId)) {
    setTimeout(() => openAlbum(deep.albumId!, deep.spread ?? 0), 300);
  }
}

/* Event Bindings */
$('ambience').addEventListener('click', () => {
  const next: Ambience = document.documentElement.dataset.ambience === 'evening' ? 'day' : 'evening';
  applyAmbience(next, false);
  toast(next === 'evening' ? '已切换至暮色灯影' : '已切换至日间暖阳');
});

$('catalog-toggle').addEventListener('click', () => toggleCatalog(false));
$('catalog-close').addEventListener('click', () => {
  show($('catalog'), false);
  $('catalog-toggle').setAttribute('aria-expanded', 'false');
  $('catalog-toggle').focus();
});
$('catalog-search').addEventListener('input', e => {
  searchQuery = (e.target as HTMLInputElement).value;
  makeCatalog();
});
$('fallback-catalog').addEventListener('click', () => toggleCatalog(false));

$('zoom-in').addEventListener('click', () => scene?.setZoom(scene.zoom * 1.18));
$('zoom-out').addEventListener('click', () => scene?.setZoom(scene.zoom / 1.18));
$('reset').addEventListener('click', () => scene?.reset());

$('filters').querySelectorAll<HTMLButtonElement>('.filter').forEach(button => {
  button.addEventListener('click', () => {
    if (active) return;
    filter = button.dataset.category!;
    scene?.filter(filter);
    $('filters').querySelectorAll('.filter').forEach(b => {
      b.classList.toggle('active', b === button);
      b.setAttribute('aria-pressed', String(b === button));
    });
    makeCatalog();
  });
});

$('back').addEventListener('click', closeReader);
$('close-reader').addEventListener('click', closeReader);
$('prev-page').addEventListener('click', () => turn(-1));
$('next-page').addEventListener('click', () => turn(1));
$('inspect-photo').addEventListener('click', () => openLightbox());
$('slideshow').addEventListener('click', toggleSlideshow);

$('share-album').addEventListener('click', async () => {
  if (!active) return;
  syncHash(active, spread);
  try {
    await navigator.clipboard.writeText(location.href);
    toast('已复制画册分享链接，可直接发给朋友');
  } catch {
    toast('已更新地址栏链接，请从浏览器地址栏复制');
  }
});

$('lightbox-close').addEventListener('click', closeLightbox);
$('lightbox-prev').addEventListener('click', () => {
  if (lightboxIndex > 0) { lightboxIndex--; renderLightbox(); }
});
$('lightbox-next').addEventListener('click', () => {
  if (active && lightboxIndex < active.pages.length - 1) { lightboxIndex++; renderLightbox(); }
});
$('lightbox').addEventListener('click', e => {
  if (e.target === $('lightbox') || e.target === $('lightbox-media')) closeLightbox();
});

$('sound').addEventListener('click', () => {
  soundEnabled = !soundEnabled;
  $('sound').classList.toggle('sound-off', !soundEnabled);
  $('sound').setAttribute('aria-pressed', String(soundEnabled));
  $('sound').setAttribute('aria-label', soundEnabled ? '关闭翻页音效' : '开启翻页音效');
  if (soundEnabled) rustle();
  toast(soundEnabled ? '翻页音效已开启' : '翻页音效已关闭');
});

$('help').addEventListener('click', () => $<HTMLDialogElement>('help-dialog').showModal());
$('add-album').addEventListener('click', () => {
  if (active) return;
  $<HTMLDialogElement>('create-dialog').showModal();
});

document.querySelectorAll<HTMLButtonElement>('[data-close]').forEach(b =>
  b.addEventListener('click', () => b.closest('dialog')?.close()),
);
document.querySelectorAll('dialog').forEach(dialog =>
  dialog.addEventListener('click', e => {
    if (e.target === dialog) {
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
    }
  }),
);

$('fullscreen').addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    toast('此浏览器暂不支持全屏，可使用浏览器的全屏功能。');
  }
});

$('play-video').addEventListener('click', async () => {
  const playing = currentVideos.some(v => !v.paused);
  if (playing) {
    currentVideos.forEach(v => v.pause());
    $('play-video').querySelector('span')!.textContent = '继续播放';
  } else {
    stopSlideshow(true);
    const results = await Promise.allSettled(currentVideos.map(v => v.play()));
    if (results.some(r => r.status === 'rejected')) toast('这段影像暂时无法播放，请检查文件格式。');
    else $('play-video').querySelector('span')!.textContent = '暂停影像';
  }
});

$('video-mute').addEventListener('click', () => {
  const muted = !currentVideos[0]?.muted;
  currentVideos.forEach(v => { v.muted = muted; });
  $('video-mute').textContent = muted ? '声音关闭' : '声音开启';
  $('video-mute').setAttribute('aria-label', muted ? '开启视频声音' : '关闭视频声音');
});

window.addEventListener('hashchange', () => {
  const { albumId, spread: targetSpread } = parseHash();
  if (!albumId && active) {
    closeReader();
  } else if (albumId && !active && allAlbums.some(a => a.id === albumId)) {
    openAlbum(albumId, targetSpread ?? 0);
  }
});

document.addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]') || ['INPUT', 'SELECT', 'TEXTAREA'].includes((e.target as HTMLElement).tagName)) return;

  if (lightboxIndex >= 0) {
    if (e.key === 'Escape') { closeLightbox(); return; }
    if (e.key === 'ArrowLeft' && lightboxIndex > 0) { e.preventDefault(); lightboxIndex--; renderLightbox(); return; }
    if (e.key === 'ArrowRight' && active && lightboxIndex < active.pages.length - 1) { e.preventDefault(); lightboxIndex++; renderLightbox(); return; }
    return;
  }

  if (e.key === 'Escape') {
    if (active) closeReader();
    else {
      show($('catalog'), false);
      $('catalog-toggle').setAttribute('aria-expanded', 'false');
    }
  }
  if (active && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault();
    turn(e.key === 'ArrowLeft' ? -1 : 1);
  }
  if (active && e.key === ' ') {
    e.preventDefault();
    if (currentVideos.length) $('play-video').click();
    else toggleSlideshow();
  }
  if (active && (e.key === 'l' || e.key === 'L')) {
    e.preventDefault();
    openLightbox();
  }
  if (active && (e.key === 'f' || e.key === 'F')) {
    e.preventDefault();
    $('fullscreen').click();
  }
  if (!active && e.key === '/') {
    e.preventDefault();
    if ($('catalog').classList.contains('hidden')) toggleCatalog(true);
    else $('catalog-search').focus();
  }
  if (!active && (e.key === '+' || e.key === '=')) scene?.setZoom(scene.zoom * 1.18);
  if (!active && e.key === '-') scene?.setZoom(scene.zoom / 1.18);
  if (!active && e.key === '0') scene?.reset();
});

/* Upgraded Create Album Editor */
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm'];

function clearDrafts() {
  draftItems.forEach(item => {
    if (item.thumbUrl.startsWith('blob:')) URL.revokeObjectURL(item.thumbUrl);
  });
  draftItems = [];
  renderDraftList();
}

function addDraftFiles(fileList: FileList | File[]) {
  const incoming = Array.from(fileList);
  for (const file of incoming) {
    if (!ALLOWED_TYPES.includes(file.type)) {
      toast('仅支持 JPG、PNG、WebP 照片，或 MP4、WebM 视频。');
      continue;
    }
    if (draftItems.length >= 20) {
      toast('每本画册最多添加 20 页。');
      break;
    }
    const thumbUrl = file.type.startsWith('image') ? URL.createObjectURL(file) : '/media/video-cover.svg';
    draftItems.push({ file, thumbUrl, caption: '' });
  }
  renderDraftList();
}

function renderDraftList() {
  const list = $('file-list');
  list.replaceChildren();
  show(list, draftItems.length > 0);
  $('file-label').textContent = draftItems.length
    ? `已选 ${draftItems.length} / 20 页（可继续点击或拖入追加）`
    : '点击或拖入照片与视频';

  draftItems.forEach((item, index) => {
    const row = document.createElement('div');
    row.className = 'file-row';

    const thumb = document.createElement('img');
    thumb.className = 'file-thumb';
    thumb.src = item.thumbUrl;
    thumb.alt = '';

    const body = document.createElement('div');
    body.className = 'file-row-body';
    const name = document.createElement('div');
    name.className = 'file-row-name';
    name.textContent = `第 ${pad(index + 1)} 页 · ${item.file.name}`;

    const captionInput = document.createElement('input');
    captionInput.className = 'file-row-caption';
    captionInput.type = 'text';
    captionInput.maxLength = 80;
    captionInput.placeholder = '给这一页写一句心情（可选）';
    captionInput.value = item.caption;
    captionInput.addEventListener('input', () => { item.caption = captionInput.value; });

    body.append(name, captionInput);

    const actions = document.createElement('div');
    actions.className = 'file-row-actions';

    const up = document.createElement('button');
    up.type = 'button';
    up.title = '上移一页';
    up.textContent = '↑';
    up.disabled = index === 0;
    up.addEventListener('click', () => {
      [draftItems[index - 1], draftItems[index]] = [draftItems[index], draftItems[index - 1]];
      renderDraftList();
    });

    const down = document.createElement('button');
    down.type = 'button';
    down.title = '下移一页';
    down.textContent = '↓';
    down.disabled = index === draftItems.length - 1;
    down.addEventListener('click', () => {
      [draftItems[index + 1], draftItems[index]] = [draftItems[index], draftItems[index + 1]];
      renderDraftList();
    });

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.title = '移除这一页';
    remove.textContent = '✕';
    remove.addEventListener('click', () => {
      const [removed] = draftItems.splice(index, 1);
      if (removed.thumbUrl.startsWith('blob:')) URL.revokeObjectURL(removed.thumbUrl);
      renderDraftList();
    });

    actions.append(up, down, remove);
    row.append(thumb, body, actions);
    list.append(row);
  });
}

document.querySelectorAll<HTMLButtonElement>('.swatch').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.swatch').forEach(s => s.classList.remove('active'));
    btn.classList.add('active');
    const color = btn.dataset.color!;
    selectedInk = btn.dataset.ink!;
    $<HTMLInputElement>('album-color').value = color;
  });
});

$<HTMLInputElement>('album-color').addEventListener('input', e => {
  document.querySelectorAll('.swatch').forEach(s => s.classList.remove('active'));
  selectedInk = contrastInk((e.target as HTMLInputElement).value);
});

$<HTMLInputElement>('media-files').addEventListener('change', e => {
  const input = e.target as HTMLInputElement;
  if (input.files?.length) addDraftFiles(input.files);
  input.value = '';
});

const dropzone = $('upload-dropzone');
['dragenter', 'dragover'].forEach(evt => {
  dropzone.addEventListener(evt, e => {
    e.preventDefault();
    dropzone.classList.add('is-dragover');
  });
});
['dragleave', 'drop'].forEach(evt => {
  dropzone.addEventListener(evt, e => {
    e.preventDefault();
    dropzone.classList.remove('is-dragover');
  });
});
dropzone.addEventListener('drop', e => {
  const files = (e as DragEvent).dataTransfer?.files;
  if (files?.length) addDraftFiles(files);
});

async function videoPoster(file: File): Promise<Blob | undefined> {
  return new Promise(resolve => {
    const video = document.createElement('video');
    const url = URL.createObjectURL(file);
    video.src = url;
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    let done = false;
    const finish = (blob?: Blob) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      resolve(blob);
    };
    const timer = setTimeout(() => finish(), 6000);
    video.onerror = () => finish();
    video.onloadeddata = () => {
      const c = document.createElement('canvas');
      c.width = 640;
      c.height = Math.max(1, Math.round((640 * video.videoHeight) / video.videoWidth));
      c.getContext('2d')!.drawImage(video, 0, 0, c.width, c.height);
      c.toBlob(b => finish(b || undefined), 'image/jpeg', 0.85);
    };
  });
}

$('create-form').addEventListener('submit', async e => {
  e.preventDefault();
  const title = $<HTMLInputElement>('album-name').value.trim();
  const locationText = $<HTMLInputElement>('album-location').value.trim() || '我的独家记忆';
  if (!title) {
    toast('为这本画册取一个名字吧。');
    return;
  }
  if (!draftItems.length || draftItems.length > 20) {
    toast('请选择 1–20 个照片或视频。');
    return;
  }
  const files = draftItems.map(d => d.file);
  if (files.reduce((sum, f) => sum + f.size, 0) > 200 * 1024 * 1024) {
    toast('每本画册最多保存 200 MB，请减少文件或压缩视频。');
    return;
  }

  const button = $<HTMLButtonElement>('create-submit');
  button.disabled = true;
  button.textContent = '正在装订你的时光…';
  const newIndex = allAlbums.length;

  try {
    const posters: (Blob | undefined)[] = [];
    for (let start = 0; start < files.length; start += 3) {
      const batch = await Promise.all(
        files.slice(start, start + 3).map(file => (file.type.startsWith('video') ? videoPoster(file) : Promise.resolve(undefined))),
      );
      posters.push(...batch);
    }

    const pages: AlbumPage[] = draftItems.map((item, i) => ({
      type: item.file.type.startsWith('video') ? 'video' : 'photo',
      src: URL.createObjectURL(item.file),
      caption: item.caption.trim() || undefined,
      poster: item.file.type.startsWith('video')
        ? (posters[i] ? URL.createObjectURL(posters[i]!) : '/media/video-cover.svg')
        : undefined,
    }));

    const color = $<HTMLInputElement>('album-color').value;
    const album: Album = {
      id: crypto.randomUUID(),
      title,
      subtitle: 'MY PERSONAL MEMORIES',
      category: $<HTMLSelectElement>('album-category').value as Album['category'],
      color,
      ink: selectedInk,
      cover: pages[0].type === 'photo' ? pages[0].src : pages[0].poster!,
      layout: $<HTMLSelectElement>('album-layout').value as Album['layout'],
      date: new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit' }).format(new Date()),
      location: locationText,
      x: -5.6 + (newIndex % 4) * 3.95,
      z: -4.6 + Math.floor(newIndex / 4) * 5.1,
      angle: ((newIndex % 5) - 2) * 0.03,
      pages,
      isLocal: true,
    };

    await saveAlbum({ album, files, posters });
    allAlbums.push(album);
    if (scene) await scene.addAlbum(album);

    filter = '全部';
    scene?.filter(filter);
    $('filters').querySelectorAll<HTMLButtonElement>('.filter').forEach(b => {
      const selected = b.dataset.category === '全部';
      b.classList.toggle('active', selected);
      b.setAttribute('aria-pressed', String(selected));
    });
    makeCatalog();

    $<HTMLDialogElement>('create-dialog').close();
    $<HTMLFormElement>('create-form').reset();
    clearDrafts();
    toast('新画册已收藏在这台设备，点开看看吧。');
    openAlbum(album.id);
  } catch (error) {
    console.error('Could not save local album', error);
    toast('保存未完成：浏览器存储可能已满或不可用，请重试。');
  } finally {
    button.disabled = false;
    button.textContent = '放到我的桌面';
  }
});

window.addEventListener('pagehide', () => {
  stopSlideshow(true);
  currentVideos.forEach(v => v.pause());
});

void boot();
