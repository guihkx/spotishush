import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = path.join(root, 'src')
const artifacts = path.join(root, 'web-ext-artifacts')
const webExtModule = fileURLToPath(import.meta.resolve('web-ext'))
const webExtCli = path.join(path.dirname(webExtModule), 'bin', 'web-ext.js')
const sourceManifest = JSON.parse(await fs.readFile(path.join(source, 'manifest.json'), 'utf8'))
const diagnostic = process.argv.includes('--diagnostic')
const builds = [
  {
    target: 'chromium',
    configure (manifest) {
      delete manifest.background.scripts
      delete manifest.browser_specific_settings
    }
  },
  {
    target: 'firefox',
    configure (manifest) {
      delete manifest.background.service_worker
      manifest.browser_specific_settings.gecko.strict_min_version = '142.0'
    }
  }
]

for (const { target, configure } of builds) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), `spotishush-${target}-`))
  const buildSource = path.join(tempDir, 'src')
  const outputDir = path.join(artifacts, target)
  const manifest = structuredClone(sourceManifest)
  configure(manifest)

  try {
    await fs.cp(source, buildSource, { recursive: true })
    if (diagnostic) {
      const contentScriptPath = path.join(buildSource, 'spotishush.js')
      const contentScript = await fs.readFile(contentScriptPath, 'utf8')
      const releaseFlag = 'const DIAGNOSTIC_LOGGING = false'
      if (!contentScript.includes(releaseFlag)) {
        throw new Error('Could not enable diagnostics: build flag was not found.')
      }
      await fs.writeFile(contentScriptPath, contentScript.replace(
        releaseFlag,
        'const DIAGNOSTIC_LOGGING = true'
      ))
    }
    await fs.writeFile(path.join(buildSource, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
    const env = { ...process.env, NO_UPDATE_NOTIFIER: '1' }
    if (target === 'firefox') {
      const lint = spawnSync(process.execPath, [webExtCli, 'lint', '--source-dir', buildSource], {
        cwd: root,
        env,
        stdio: 'inherit'
      })
      if (lint.error) throw lint.error
      if (lint.status !== 0) {
        process.exitCode = lint.status || 1
        continue
      }
    }
    const result = spawnSync(process.execPath, [
      webExtCli,
      'build',
      '--source-dir', buildSource,
      '--artifacts-dir', outputDir,
      '--filename', `spotishush-${manifest.version}-${target}${diagnostic ? '-diagnostic' : ''}.zip`,
      '--overwrite-dest'
    ], { cwd: root, env, stdio: 'inherit' })
    if (result.error) throw result.error
    if (result.status !== 0) process.exitCode = result.status || 1
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true })
  }
}
