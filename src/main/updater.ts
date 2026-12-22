import { app } from 'electron'
import { EventEmitter } from 'events'
import { autoUpdater } from 'electron-updater'
import type { UpdateState } from '../shared/types'

/** New versions come from the GitHub releases named in electron-builder.yml. They download in the background,
 *  a small note offers a restart, and if it is closed the new version is put in when Rapid closes anyway. */
class Updater extends EventEmitter {
  state: UpdateState = { status: 'idle', version: '', progress: 0, error: '', dismissed: false }
  private started = false

  init() {
    if (this.started) return
    this.started = true
    // A test can show the note without a real release.
    if (!app.isPackaged) { if (process.env.RAPID_FAKE_UPDATE) setTimeout(() => this.set({ status: 'ready', version: process.env.RAPID_FAKE_UPDATE! }), 3000); return }
    autoUpdater.autoDownload = true
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.allowPrerelease = false
    autoUpdater.logger = null
    autoUpdater.on('checking-for-update', () => { if (this.state.status !== 'ready') this.set({ status: 'checking', error: '' }) })
    autoUpdater.on('update-not-available', () => this.set({ status: 'latest' }))
    autoUpdater.on('update-available', (i) => this.set({ status: 'downloading', version: i.version, progress: 0 }))
    autoUpdater.on('download-progress', (p) => this.set({ status: 'downloading', progress: Math.round(p.percent) }))
    autoUpdater.on('update-downloaded', (i) => this.set({ status: 'ready', version: i.version, dismissed: false }))
    autoUpdater.on('error', (e) => { if (this.state.status !== 'ready') this.set({ status: 'error', error: String(e?.message ?? e).split('\n')[0].slice(0, 200) }) })
    setTimeout(() => this.check(), 20_000)
    setInterval(() => this.check(), 4 * 3_600_000)
  }
  private set(patch: Partial<UpdateState>) { this.state = { ...this.state, ...patch }; this.emit('change') }

  check() {
    if (!app.isPackaged) { this.set({ status: 'error', error: 'Updates work only in the installed app' }); return }
    if (this.state.status === 'ready' || this.state.status === 'downloading') return
    autoUpdater.checkForUpdates().catch(() => { /* reported by the error event */ })
  }
  dismiss() { this.set({ dismissed: true }) }
  install() {
    if (this.state.status !== 'ready') return
    if (!app.isPackaged) { app.relaunch(); app.quit(); return }
    // Silent, then Rapid opens again on the new version.
    setImmediate(() => autoUpdater.quitAndInstall(true, true))
  }
}
export const updater = new Updater()
