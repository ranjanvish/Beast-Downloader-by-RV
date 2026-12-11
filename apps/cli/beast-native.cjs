'use strict'
function main() {
  const fs = require('node:fs')
  const path = require('node:path')
  const { spawn, execFileSync } = require('node:child_process')
  const install = path.resolve(__dirname, '../..')
  const directory = path.join(install, 'native-bridge')
  const chromeOrigin = 'chrome-extension://benahkocbpfkjlejjgppahbeenkajjdb/'
  const firefoxId = 'beast-companion@ranjanvish'
  if (process.argv.includes('--register')) {
    fs.mkdirSync(directory, { recursive: true })
    const executable = path.join(directory, 'launch.cmd')
    fs.writeFileSync(
      executable,
      `@echo off\r\n"${path.join(install, 'resources/resources/node/node.exe')}" "${__filename}" %*\r\n`
    )
    const common = {
      name: 'com.rv.beast',
      description: 'Beast Downloader launcher',
      path: executable,
      type: 'stdio'
    }
    const chromium = path.join(directory, 'chromium.json'),
      firefox = path.join(directory, 'firefox.json')
    fs.writeFileSync(chromium, JSON.stringify({ ...common, allowed_origins: [chromeOrigin] }))
    fs.writeFileSync(firefox, JSON.stringify({ ...common, allowed_extensions: [firefoxId] }))
    for (const vendor of [
      'Google\\Chrome',
      'Chromium',
      'Microsoft\\Edge',
      'BraveSoftware\\Brave-Browser',
      'Vivaldi',
      'Opera Software',
      'Yandex\\YandexBrowser',
      'Mozilla'
    ]) {
      execFileSync(
        'reg.exe',
        [
          'add',
          `HKCU\\Software\\${vendor}\\NativeMessagingHosts\\com.rv.beast`,
          '/ve',
          '/t',
          'REG_SZ',
          '/d',
          vendor === 'Mozilla' ? firefox : chromium,
          '/f'
        ],
        { windowsHide: true, stdio: 'ignore' }
      )
    }
    process.exit(0)
  }
  const trustedChrome = process.argv.includes(chromeOrigin)
  const trustedFirefox = process.argv.includes(firefoxId)
  function reply(value) {
    const body = Buffer.from(JSON.stringify(value)),
      header = Buffer.alloc(4)
    header.writeUInt32LE(body.length)
    process.stdout.write(Buffer.concat([header, body]), () => process.exit(0))
  }
  if (!(trustedChrome || trustedFirefox)) {
    reply({ ok: false, error: 'Caller not allowed' })
    return
  }
  let input = Buffer.alloc(0),
    handled = false
  const timeout = setTimeout(() => process.exit(1), 10_000)
  process.stdin.on('data', (chunk) => {
    if (handled) {
      return
    }
    input = Buffer.concat([input, chunk])
    if (input.length < 4) {
      return
    }
    const length = input.readUInt32LE(0)
    if (length > 4096) {
      handled = true
      reply({ ok: false, error: 'Request too large' })
      return
    }
    if (input.length < length + 4) {
      return
    }
    handled = true
    clearTimeout(timeout)
    try {
      const message = JSON.parse(input.subarray(4, 4 + length).toString())
      if (message.action !== 'launch') {
        throw new Error('Unsupported action')
      }
      if (trustedFirefox) {
        if (!/^moz-extension:\/\/[a-f0-9-]{36}$/.test(message.origin)) {
          throw new Error('Invalid origin')
        }
        fs.mkdirSync(directory, { recursive: true })
        const file = path.join(directory, 'firefox-origins.json')
        let origins = []
        try {
          origins = JSON.parse(fs.readFileSync(file, 'utf8'))
        } catch {}
        fs.writeFileSync(
          file,
          JSON.stringify([...new Set([...origins, message.origin])].slice(-32))
        )
      }
      const child = spawn(path.join(install, 'beast-downloader.exe'), ['--background'], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true
      })
      child.once('error', () => reply({ ok: false, error: 'Could not start Beast' }))
      child.once('spawn', () => {
        child.unref()
        reply({ ok: true })
      })
    } catch (error) {
      reply({ ok: false, error: error.message })
    }
  })
}
main()
