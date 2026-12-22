// Publishes one GitHub release with the Windows installer (which installed copies update from) and the Android APK.
// Needs GH_TOKEN, a token that can write to the repository, and the Android signing key in ~/.rapid-android.
import { spawnSync } from 'child_process'
import { copyFileSync, existsSync, readFileSync, statSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'

const fail = (m) => { console.error('Release stopped: ' + m); process.exit(1) }
const token = process.env.GH_TOKEN || fail('set GH_TOKEN to a GitHub token that can write to the repository')
const version = JSON.parse(readFileSync('package.json', 'utf8')).version
const yml = readFileSync('electron-builder.yml', 'utf8')
const owner = /owner:\s*([\w.-]+)/.exec(yml)?.[1], repo = /repo:\s*([\w.-]+)/.exec(yml)?.[1]
if (!owner || !repo) fail('owner and repo are missing from the publish line in electron-builder.yml')
// A phone only installs a new version over the old one when both carry the same signature.
if (!existsSync(join(homedir(), '.rapid-android', 'key.properties'))) fail('the Android signing key is not in ~/.rapid-android, so the APK would not install over earlier versions')

const run = (cmd, args, env = {}) => {
  console.log(`\n> ${cmd} ${args.join(' ')}`)
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32', env: { ...process.env, ...env } })
  if (r.status !== 0) fail(`${cmd} ${args.join(' ')} ended with ${r.status}`)
}

// 1. Android first: if it does not build, nothing is published.
const out = join(process.env.LOCALAPPDATA ?? '', 'RapidAndroidBuild', 'app', 'outputs', 'apk', 'release', 'app-release.apk')
const before = existsSync(out) ? statSync(out).mtimeMs : 0
run('sh', ['android/b.sh', ':app:assembleRelease'])
if (!existsSync(out) || statSync(out).mtimeMs <= before) fail('the APK was not built; see %LOCALAPPDATA%\\RapidAndroidBuild\\log.txt')
const apkName = `Rapid-Browser-${version}-android.apk`, apk = join('dist', apkName)
copyFileSync(out, apk)

// 2. Windows: electron-builder makes the release v<version> with the installer, its blockmap and latest.yml.
run('npm', ['run', 'build'])
run('npx', ['electron-builder', '--win', 'nsis', '--publish', 'always'], { GH_TOKEN: token })

// 3. The APK joins the same release.
const api = (path, init = {}) => fetch(`https://api.github.com/repos/${owner}/${repo}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', ...init.headers } })
const list = await (await api('/releases?per_page=30')).json()
const rel = Array.isArray(list) ? list.find((r) => r.tag_name === `v${version}`) : null
if (!rel) fail(`release v${version} was not found on GitHub`)
for (const a of rel.assets ?? []) if (a.name === apkName) await api(`/releases/assets/${a.id}`, { method: 'DELETE' })
const up = await fetch(`https://uploads.github.com/repos/${owner}/${repo}/releases/${rel.id}/assets?name=${encodeURIComponent(apkName)}`, {
  method: 'POST', body: readFileSync(apk),
  headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/vnd.android.package-archive' },
})
if (!up.ok) fail(`the APK upload was refused: ${up.status} ${await up.text()}`)
console.log(`\nReleased ${version}: ${rel.html_url}${rel.draft ? ' (a draft: publish it on GitHub so installed copies see it)' : ''}`)
