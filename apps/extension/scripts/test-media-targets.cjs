'use strict'
const fs = require('node:fs'),
  vm = require('node:vm'),
  path = require('node:path'),
  assert = require('node:assert/strict'),
  { stripTypeScriptTypes } = require('node:module'),
  { parseHTML } = require('linkedom')
const { document, window } = parseHTML('<html><body></body></html>')
Object.defineProperty(document, 'baseURI', { value: 'https://example.com/page' })
const result = {}
const code =
  stripTypeScriptTypes(fs.readFileSync(path.join(__dirname, '../lib/clicked-media.ts'), 'utf8'))
    .replace("import { publicUrl } from './media'", "const { publicUrl } = require('./media')")
    .replace(/export function /g, 'function ') +
  '\nObject.assign(exports,{clickedMedia,isMediaPage,backgroundSource})'
vm.runInNewContext(code, {
  exports: result,
  require: () => ({ publicUrl: (v) => typeof v === 'string' && /^https?:\/\//.test(v) }),
  URL,
  document,
  HTMLImageElement: window.HTMLImageElement,
  location: { href: 'https://example.com/page' },
  getComputedStyle: (e) => ({ backgroundImage: e.getAttribute('data-background') || 'none' })
})
const { clickedMedia, isMediaPage, backgroundSource } = result
document.body.innerHTML = '<video><source src="https://media.example.com/clip.mp4"></video>'
document.querySelector('source').src = 'https://media.example.com/clip.mp4'
assert.equal(
  clickedMedia(document.querySelector('video')).target,
  'https://media.example.com/clip.mp4'
)
document.body.innerHTML = '<div data-background="url(https://images.example.com/photo.jpg)"></div>'
assert.equal(clickedMedia(document.body.firstChild).kind, 'image')
assert.equal(clickedMedia(document.body.firstChild).target, 'https://images.example.com/photo.jpg')
document.body.setAttribute('data-background', 'url(https://images.example.com/background.jpg)')
assert.equal(backgroundSource(document.body), '')
assert.equal(isMediaPage('https://mixkit.co/free-stock-video/sunset-at-beach-123/'), true)
assert.equal(isMediaPage('https://mixkit.co/free-stock-video/'), false)
assert.equal(isMediaPage('https://vimeo.com/12345'), true)
assert.equal(isMediaPage('https://www.youtube.com/watch?v=123'), true)
document.body.innerHTML =
  '<picture><source srcset="https://images.example.com/full.webp 1600w"><img src="https://images.example.com/small.jpg" srcset="https://images.example.com/medium.jpg 800w"></picture>'
const img = document.querySelector('img')
img.srcset = img.getAttribute('srcset')
assert.equal(clickedMedia(img).variants[0].url, 'https://images.example.com/full.webp')
console.log(
  'PASS: source-only video before play, CSS image, page-background exclusion, Mixkit/Vimeo/YouTube permalink, picture responsive image sizes.'
)
