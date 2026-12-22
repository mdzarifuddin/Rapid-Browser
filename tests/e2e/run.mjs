// Runs all suites at once; each uses its own temporary profile folder.
import { spawn } from 'child_process'
const run = (f, ...args) => new Promise((r) => spawn(process.execPath, [new URL(f, import.meta.url).pathname.replace(/^\/(\w:)/, '$1').replaceAll('%20', ' '), ...args], { stdio: 'inherit' }).on('exit', r))
process.exitCode = (await Promise.all([run('local.mjs'), run('live.mjs', 'web'), run('live.mjs', 'social'), run('features.mjs'), run('downloads.mjs'), run('youtube.mjs'), run('vpn.mjs'), run('video.mjs', 'page'), run('video.mjs', 'save'), run('playlist.mjs'), run('icons.mjs'), run('stress.mjs'), run('passwords.mjs'), run('marks.mjs'), run('extbar.mjs')])).some(Boolean) ? 1 : 0
