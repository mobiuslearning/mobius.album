import test from 'node:test';
import assert from 'node:assert/strict';
import { albumToMarkdown } from '../src/lib/markdown-export.ts';
import { parseAlbumPages } from '../src/lib/markdown-albums.ts';

test('exports project album to valid Markdown that round-trips through parseAlbumPages', () => {
  const album = {
    id: 'summer-trip',
    title: '夏日的 "海风"',
    subtitle: 'SUMMER BREEZE',
    category: '旅途',
    color: '#40564b',
    ink: '#f8f2df',
    cover: '/media/coast.jpg',
    layout: 'inset',
    date: '2026 · 07',
    location: '青岛',
    x: 0,
    z: 0,
    angle: 0,
    pages: [
      { type: 'photo', src: '/media/coast.jpg', caption: '海边的清晨。' },
      { type: 'video', src: 'https://cdn.example.com/wave.mp4', poster: 'https://cdn.example.com/wave.jpg', caption: '潮声阵阵。' },
    ],
  };

  const md = albumToMarkdown(album);
  assert.match(md, /^---\n/);
  assert.match(md, /title: "夏日的 \\"海风\\""/);
  assert.match(md, /category: "旅途"/);

  const body = md.replace(/^---\n[\s\S]*?\n---\n\n/, '');
  const parsed = parseAlbumPages(body, 'summer-trip.md');
  assert.deepEqual(parsed, album.pages);
});

test('replaces local blob URLs with clean /media/ placeholders when exporting browser albums', () => {
  const localAlbum = {
    id: '123e4567-e89b-12d3-a456-426614174000',
    title: '本地相册',
    subtitle: 'MY PERSONAL MEMORIES',
    category: '日常',
    color: '#8f5b47',
    ink: '#fbf4e8',
    cover: 'blob:http://localhost:4321/abc',
    layout: 'split',
    date: '2026/12',
    location: '家里',
    x: 0,
    z: 0,
    angle: 0,
    isLocal: true,
    pages: [
      { type: 'photo', src: 'blob:http://localhost:4321/p1', caption: '第一张' },
      { type: 'video', src: 'blob:http://localhost:4321/v2', poster: 'blob:http://localhost:4321/vp2' },
    ],
  };

  const md = albumToMarkdown(localAlbum);
  assert.doesNotMatch(md, /blob:/);
  const body = md.replace(/^---\n[\s\S]*?\n---\n\n/, '');
  const parsed = parseAlbumPages(body, 'local.md');
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].type, 'photo');
  assert.match(parsed[0].src, /^\/media\/123e4567.*-01\.jpg$/);
  assert.equal(parsed[0].caption, '第一张');
  assert.equal(parsed[1].type, 'video');
  assert.match(parsed[1].src, /^\/media\/123e4567.*-02\.mp4$/);
  assert.match(parsed[1].poster, /^\/media\/123e4567.*-02-poster\.jpg$/);
});
