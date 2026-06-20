// ponytail: inline Netscape-bookmark parser; avoids a DOM dep by
// running the lightweight html-parse-stringify equivalent ourselves
// via DOMParser (native in browsers).

interface ChromeBookmarkNode {
  name: string;
  type: 'folder' | 'url';
  url?: string;
  date_added?: string;
  children?: ChromeBookmarkNode[];
}

interface ChromeBookmarkRoots {
  bookmark_bar?: ChromeBookmarkNode;
  synced?: ChromeBookmarkNode;
  other?: ChromeBookmarkNode;
}

interface ChromeBookmarkFile {
  roots: ChromeBookmarkRoots;
  version: number;
}

// Netscape bookmark format: <H3> for folders, <A HREF="..."> for URLs,
// <DD> attributes carry ADD_DATE. Folder children are wrapped in <DL>.
// Chrome uses DD for ADD_DATE (string of unix seconds).
function attr(el: Element, name: string): string | undefined {
  const v = el.getAttribute(name);
  return v ?? undefined;
}

function dateAdded(el: Element): string | undefined {
  // Netscape uses ADD_DATE on <A> and <H3>; Chrome writes it on <DD>.
  const direct = attr(el, 'add_date') ?? attr(el, 'ADD_DATE');
  if (direct) return direct;
  const dd = el.previousElementSibling;
  if (dd?.tagName === 'DD') {
    const v = attr(dd, 'add_date') ?? attr(dd, 'ADD_DATE');
    if (v) return v;
  }
  return undefined;
}

function parseFolder(dl: Element): ChromeBookmarkNode[] {
  const out: ChromeBookmarkNode[] = [];
  for (const child of Array.from(dl.children)) {
    if (child.tagName === 'DT') {
      const inner = child.firstElementChild;
      if (!inner) continue;
      if (inner.tagName === 'H3') {
        const folder: ChromeBookmarkNode = {
          name: inner.textContent ?? '',
          type: 'folder',
          date_added: dateAdded(inner),
        };
        const sub = inner.nextElementSibling;
        if (sub?.tagName === 'DL') {
          folder.children = parseFolder(sub);
        }
        out.push(folder);
      } else if (inner.tagName === 'A') {
        const node: ChromeBookmarkNode = {
          name: inner.textContent ?? '',
          type: 'url',
          url: attr(inner, 'href'),
          date_added: dateAdded(inner),
        };
        if (node.url) out.push(node);
      }
    }
  }
  return out;
}

/**
 * Convert Chrome's "Export Bookmarks" HTML (Netscape format) into the
 * JSON shape the server's chrome.ts connector expects.
 */
export function parseChromeHtml(html: string): ChromeBookmarkFile {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  // The Netscape export puts everything inside a top-level <DL> directly
  // under <body>. Chrome nests it as: <body><DL>...<DT><H3>Bookmarks bar
  // <DL>...</DL></DT>...</DL></body>.
  const outerDl = doc.body.querySelector(':scope > DL')
    ?? doc.body.querySelector('DL');
  if (!outerDl) {
    throw new Error('No bookmark list found in HTML export');
  }

  const children = parseFolder(outerDl);
  const find = (prefix: string): ChromeBookmarkNode | undefined =>
    children.find(c => c.type === 'folder' && c.name.toLowerCase().startsWith(prefix));

  // Chrome names the roots "Bookmarks bar", "Other bookmarks", "Mobile bookmarks".
  const bar = find('bookmarks bar') ?? children.find(c => c.type === 'folder');
  const other = find('other bookmarks');
  const synced = find('mobile bookmarks');

  return {
    roots: {
      ...(bar ? { bookmark_bar: bar } : {}),
      ...(other ? { other } : {}),
      ...(synced ? { synced } : {}),
    },
    version: 1,
  };
}

/**
 * Sniff a user-dropped file: returns true if it looks like HTML.
 * Cheap — reads the first 256 bytes and looks for a tag.
 */
export function looksLikeChromeHtml(file: File): Promise<boolean> {
  return file.slice(0, 256).text().then(s => /^\s*<(?:!doctype|html|dl)/i.test(s));
}