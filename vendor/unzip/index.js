// Unpacks extension packages. Writes plain files only: no links, no file modes, nothing outside the target folder.
const { inflateRawSync } = require('zlib')
const { mkdirSync, writeFileSync } = require('fs')
const { dirname, resolve, sep } = require('path')
const MAX_TOTAL = 400 * 1024 * 1024, MAX_FILES = 20000

module.exports = class Zip {
  constructor(data) { this.data = Buffer.from(data) }
  extractAllTo(target) {
    const b = this.data, root = resolve(target)
    let end = b.length - 22
    while (end >= 0 && b.readUInt32LE(end) !== 0x06054b50) end--
    if (end < 0) throw new Error('Not a zip file')
    const count = b.readUInt16LE(end + 10)
    let at = b.readUInt32LE(end + 16), total = 0
    if (count > MAX_FILES) throw new Error('Too many files in the package')
    const seen = new Set()
    for (let i = 0; i < count; i++) {
      if (b.readUInt32LE(at) !== 0x02014b50) throw new Error('Damaged zip file')
      const method = b.readUInt16LE(at + 10), packed = b.readUInt32LE(at + 20), size = b.readUInt32LE(at + 24)
      const nameLength = b.readUInt16LE(at + 28), local = b.readUInt32LE(at + 42)
      const name = b.toString('utf8', at + 46, at + 46 + nameLength).replace(/\\/g, '/')
      const link = ((b.readUInt32LE(at + 38) >>> 16) & 0xf000) === 0xa000
      at += 46 + nameLength + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32)
      const file = resolve(root, name)
      if (name.includes(':') || name.includes('\0') || (file !== root && !file.startsWith(root + sep))) throw new Error('Unsafe path in the package')
      if (name.endsWith('/') || link) continue
      if (seen.has(file.toLowerCase())) throw new Error('The package holds the same file twice')
      seen.add(file.toLowerCase())
      total += size
      if (total > MAX_TOTAL) throw new Error('The package is too large')
      const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28), raw = b.subarray(start, start + packed)
      if (method !== 0 && method !== 8) throw new Error('Unknown compression')
      const out = method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: Math.max(size, 1) })
      if (out.length !== size) throw new Error('Damaged zip file')
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, out)
    }
  }
}
