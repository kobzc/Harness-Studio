export type UriOpener = (uri: string) => void | Promise<void>;

let customUriOpener: UriOpener | null = null;

export function setUriOpener(opener: UriOpener | null): void {
  customUriOpener = opener;
}

export function joinProjectPath(rootPath: string, relPath: string): string {
  const cleanRoot = rootPath.replaceAll('\\', '/').replace(/\/+$/, '');
  const cleanRel = relPath.replaceAll('\\', '/').replace(/^\/+/, '');
  if (!cleanRoot) {
    return cleanRel;
  }
  if (!cleanRel) {
    return cleanRoot;
  }
  return `${cleanRoot}/${cleanRel}`;
}

export function buildVsCodeFileUri(absPath: string, line?: number, col?: number): string {
  const normalized = absPath.replaceAll('\\', '/').replace(/^\/\/\?\//, '');
  const isWindowsDrive = /^[A-Za-z]:(?:\/|$)/.test(normalized);

  let encodedPath: string;
  if (isWindowsDrive) {
    const drive = normalized.slice(0, 2);
    const rest = normalized.slice(2).replace(/^\/+/, '');
    const encodedSegments = rest
      .split('/')
      .filter((seg) => seg.length > 0)
      .map((seg) => encodeURIComponent(seg));
    encodedPath =
      encodedSegments.length > 0 ? `${drive}/${encodedSegments.join('/')}` : `${drive}/`;
  } else {
    const trimmed = normalized.replace(/^\/+/, '');
    const encodedSegments = trimmed
      .split('/')
      .filter((seg) => seg.length > 0)
      .map((seg) => encodeURIComponent(seg));
    encodedPath = encodedSegments.join('/');
  }

  let suffix = '';
  if (line !== undefined && Number.isFinite(line) && line >= 1) {
    suffix = `:${Math.floor(line)}`;
    if (col !== undefined && Number.isFinite(col) && col >= 1) {
      suffix += `:${Math.floor(col)}`;
    }
  }

  return `vscode://file/${encodedPath}${suffix}`;
}

export async function openInVsCode(
  absPath: string,
  line?: number,
  col?: number,
  opener?: UriOpener,
): Promise<string> {
  const uri = buildVsCodeFileUri(absPath, line, col);
  const activeOpener = opener ?? customUriOpener;

  if (activeOpener) {
    await activeOpener(uri);
    return uri;
  }

  if (typeof window !== 'undefined' && typeof window.open === 'function') {
    window.open(uri, '_blank', 'noopener,noreferrer');
  }
  return uri;
}
