'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const esbuild = require('esbuild')
const fs = require('node:fs')
const path = require('node:path')
const dir = fs.mkdtempSync(path.resolve(__dirname, '../../../work-temp/url-policy-'))
esbuild.buildSync({
  entryPoints: [path.resolve(__dirname, '../src/shared/external-url-policy.ts')],
  outfile: path.join(dir, 'policy.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs'
})
const { isSafeExternalUrl } = require(path.join(dir, 'policy.cjs'))
test('ordinary web links work', () => {
  for (const value of [
    'https://example.com/video?v=1',
    'http://example.com/',
    'https://example.com/a%20b'
  ]) {
    assert.equal(isSafeExternalUrl(value), true)
  }
})
test('non-web schemes, credentials and control characters are rejected', () => {
  for (const value of [
    'file:///C:/example.txt',
    'custom-app:open',
    'data:text/plain,example',
    'https://user:password@example.com',
    'https://example.com/\nfoo',
    null,
    {},
    `https://example.com/${'a'.repeat(8192)}`
  ]) {
    assert.equal(isSafeExternalUrl(value), false)
  }
})
