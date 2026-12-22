import { nativeImage, nativeTheme, type NativeImage } from 'electron'

const images = new Map<string, NativeImage>()

/** The toolbar draws these once; Windows menus only take pictures. */
export function setMenuIcons(all: unknown) {
  if (images.size || !all || typeof all !== 'object') return
  for (const [name, sizes] of Object.entries(all as Record<string, Record<string, string>>)) {
    const image = nativeImage.createEmpty()
    for (const [scale, dataURL] of Object.entries(sizes)) image.addRepresentation({ scaleFactor: Number(scale), dataURL })
    images.set(name, image)
  }
}
export const menuIcon = (name: string) => images.get((nativeTheme.shouldUseDarkColors ? 'dark' : 'light') + name)
