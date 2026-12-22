import { useState, type DragEvent } from 'react'

let held: { kind: string; key: string } | null = null
/** What is being dragged now, if it is of this kind. */
export const dragged = (kind: string) => (held?.kind === kind ? held.key : null)

/** A link dragged in from a page or another program: its address and the best title it carries. */
export function droppedLink(dt: DataTransfer): { url: string; title: string } | null {
  const url = (dt.getData('text/uri-list') || dt.getData('text/plain')).split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith('#')) ?? ''
  if (!/^https?:\/\//i.test(url)) return null
  let title = ''
  const html = dt.getData('text/html')
  if (html) { const d = new DOMParser().parseFromString(html, 'text/html'), a = d.querySelector('a'); title = (a?.textContent || a?.querySelector('img')?.alt || d.body.textContent || '').replace(/\s+/g, ' ').trim() }
  const plain = dt.getData('text/plain').trim()
  if (!title && plain && plain !== url) title = plain
  return { url, title: title.slice(0, 200) }
}
/** True while something from outside the browser's own lists is dragged, such as a link from a page. */
export const linkDrag = (dt: DataTransfer) => !held && dt.types.includes('text/uri-list')

/** Drag and drop inside a row or a list. `item(key)` gives the properties for one entry; a line shows where it will land. */
export function useDrag(kind: string, move: (key: string, to: string, after: boolean) => void, vertical = false) {
  const [drop, setDrop] = useState<{ key: string; after: boolean } | null>(null)
  return (key: string) => ({
    draggable: true,
    'data-drop': drop?.key === key ? (vertical ? 'v-' : 'h-') + (drop.after ? 'after' : 'before') : undefined,
    onDragStart: (e: DragEvent) => { held = { kind, key }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', key) },
    onDragOver: (e: DragEvent) => {
      if (!dragged(kind)) return
      e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(), after = vertical ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2
      if (drop?.key !== key || drop.after !== after) setDrop({ key, after })
    },
    onDragLeave: () => setDrop(null),
    onDrop: (e: DragEvent) => { e.preventDefault(); const from = dragged(kind); if (from && drop && from !== key) move(from, key, drop.after); held = null; setDrop(null) },
    onDragEnd: () => { held = null; setDrop(null) },
  })
}
