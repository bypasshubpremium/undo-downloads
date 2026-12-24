import { lstat, open, rename, unlink } from 'node:fs/promises';
import { extname, join, parse } from 'node:path';

const extensions = {
  Images: 'jpg jpeg png gif webp bmp svg heic avif tif tiff ico psd',
  Video: 'mp4 mkv mov avi webm wmv flv m4v mpg mpeg',
  Audio: 'mp3 wav flac aac ogg m4a opus wma',
  Documents: 'pdf doc docx xls xlsx ppt pptx odt ods odp rtf txt md csv epub',
  Archives: 'zip rar 7z tar gz tgz bz2 xz zst',
  Installers: 'exe msi msix appx dmg pkg deb rpm apk appimage iso',
  Code: 'js mjs cjs ts jsx tsx py java c h cpp hpp cs go rs rb php lua sh ps1 bat html css json xml yml yaml toml sql ipynb',
};

export const categories = [...Object.keys(extensions), 'Other'];

const categoryByExtension = new Map(
  Object.entries(extensions).flatMap(([category, list]) => list.split(' ').map((extension) => [`.${extension}`, category])),
);

export const categoryOf = (name) => categoryByExtension.get(extname(name).toLowerCase()) ?? 'Other';

export const isLeftAlone = (name) =>
  name.startsWith('.') || name.toLowerCase() === 'desktop.ini' || /\.(crdownload|part|tmp|download)$/i.test(name);

export async function statOf(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export const isRealFolder = async (path) => (await statOf(path))?.isDirectory() === true;

const reasons = { EBUSY: 'in use by another program', EXDEV: 'that folder is on another drive' };

export const reasonOf = (error) => reasons[error.code] ?? error.code ?? error.message;

export function numbered(name, count) {
  if (count === 1) return name;
  const { name: stem, ext } = parse(name);
  return `${stem} (${count})${ext}`;
}

async function reserve(folder, name) {
  for (let count = 1; ; count++) {
    const candidate = numbered(name, count);
    if (await statOf(join(folder, candidate))) continue;
    try {
      await (await open(join(folder, candidate), 'wx')).close();
      return candidate;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
}

// rename() silently replaces an existing file, so the name is first claimed with an exclusive empty file.
export async function moveWithoutReplacing(source, folder, name, beforeMove) {
  const chosen = await reserve(folder, name);
  const target = join(folder, chosen);
  try {
    await beforeMove?.(chosen);
    await rename(source, target);
  } catch (error) {
    await unlink(target);
    throw error;
  }
  return chosen;
}
