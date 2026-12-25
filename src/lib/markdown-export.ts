import type { Album } from './albums';

function escapeYaml(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ');
}

function slugifyId(album: Album): string {
  const raw = album.id.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return /^[a-z0-9]/.test(raw) ? raw : `album-${raw || 'memory'}`;
}

function safeMediaPath(src: string, fallback: string): string {
  return /^(?:https?:\/\/|\/)/i.test(src) ? src : fallback;
}

/**
 * Generates a ready-to-use Markdown album file compatible with src/content/albums/
 * and parseAlbumPages(). Blob URLs from local uploads are replaced with clear
 * /media/<slug>-<n>.* placeholders so users can drop their files into public/media/.
 */
export function albumToMarkdown(album: Album): string {
  const slug = slugifyId(album);
  const coverFallback = `/media/${slug}-01.jpg`;
  const frontmatter = [
    '---',
    `id: "${escapeYaml(slug)}"`,
    `title: "${escapeYaml(album.title)}"`,
    `subtitle: "${escapeYaml(album.subtitle || 'MY PERSONAL MEMORIES')}"`,
    `category: "${album.category}"`,
    `color: "${album.color}"`,
    `ink: "${album.ink}"`,
    `cover: "${escapeYaml(safeMediaPath(album.cover, coverFallback))}"`,
    `layout: "${album.layout}"`,
    `date: "${escapeYaml(album.date)}"`,
    `location: "${escapeYaml(album.location)}"`,
    '---',
  ].join('\n');

  const sections = album.pages.map((page, index) => {
    const num = String(index + 1).padStart(2, '0');
    const lines = [`## 第 ${index + 1} 页`, ''];
    if (page.type === 'video') {
      const videoSrc = safeMediaPath(page.src, `/media/${slug}-${num}.mp4`);
      lines.push(`[视频](${videoSrc})`);
      if (page.poster) {
        const posterSrc = safeMediaPath(page.poster, `/media/${slug}-${num}-poster.jpg`);
        lines.push('', `![视频封面](${posterSrc})`);
      }
    } else {
      const photoSrc = safeMediaPath(page.src, `/media/${slug}-${num}.jpg`);
      lines.push(`![照片](${photoSrc})`);
    }
    if (page.caption?.trim()) {
      lines.push('', page.caption.trim());
    }
    return lines.join('\n');
  });

  return `${frontmatter}\n\n${sections.join('\n\n---\n\n')}\n`;
}
