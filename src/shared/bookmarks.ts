export interface ImportNode { title: string; url?: string; children?: ImportNode[] }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const unesc = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
export const isSafeBookmarkUrl = (u: string) => /^https?:\/\//i.test(u)

/** Netscape bookmark file, the format every browser exports. */
export function parseBookmarkHtml(html: string): ImportNode[] {
  const root: ImportNode = { title: '', children: [] }
  const stack = [root]
  let pending: ImportNode | null = null
  const re = /<h3[^>]*>([\s\S]*?)<\/h3>|<a\s[^>]*?href="([^"]*)"[^>]*>([\s\S]*?)<\/a>|<dl[^>]*>|<\/dl>/gi
  for (let m; (m = re.exec(html)); ) {
    const top = stack[stack.length - 1]
    if (m[1] !== undefined) { pending = { title: unesc(m[1].replace(/<[^>]+>/g, '')).trim(), children: [] }; top.children!.push(pending) }
    else if (m[2] !== undefined) { const url = unesc(m[2]); if (isSafeBookmarkUrl(url)) top.children!.push({ title: unesc(m[3].replace(/<[^>]+>/g, '')).trim() || url, url }) }
    else if (m[0][1] === '/') { if (stack.length > 1) stack.pop() }
    else { stack.push(pending ?? top); pending = null }
  }
  return root.children!
}

export function toBookmarkHtml(nodes: ImportNode[]): string {
  const walk = (ns: ImportNode[], pad: string): string => ns.map((n) => n.children
    ? `${pad}<DT><H3>${esc(n.title)}</H3>\n${pad}<DL><p>\n${walk(n.children, pad + '    ')}${pad}</DL><p>\n`
    : `${pad}<DT><A HREF="${esc(n.url ?? '')}">${esc(n.title)}</A>\n`).join('')
  return `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n${walk(nodes, '    ')}</DL><p>\n`
}

/** Chrome, Edge and Brave "Bookmarks" JSON file. */
export function parseChromiumBookmarks(json: string): ImportNode[] {
  const conv = (n: any): ImportNode | null => {
    if (n?.type === 'url') return isSafeBookmarkUrl(n.url ?? '') ? { title: n.name || n.url, url: n.url } : null
    if (Array.isArray(n?.children)) return { title: n.name || 'Folder', children: n.children.map(conv).filter(Boolean) as ImportNode[] }
    return null
  }
  const roots = JSON.parse(json).roots ?? {}
  return Object.values(roots).map(conv).filter((n): n is ImportNode => !!n?.children?.length)
}
