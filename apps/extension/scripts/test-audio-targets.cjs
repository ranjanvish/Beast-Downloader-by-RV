'use strict'
const fs = require('node:fs')
const vm = require('node:vm')
const assert = require('node:assert/strict')
const path = require('node:path')
const { stripTypeScriptTypes } = require('node:module')
const { parseHTML } = require('linkedom')
const { document, window } = parseHTML('<html><body></body></html>')
Object.defineProperty(document, 'baseURI', { value: 'https://example.com/music/' })
window.HTMLElement.prototype.getBoundingClientRect = () => ({ width: 400, height: 80 })
const exportsObject = {}
const code =
  stripTypeScriptTypes(fs.readFileSync(path.join(__dirname, '../lib/audio-targets.ts'), 'utf8'))
    .replace("import { publicUrl } from './media'", "const { publicUrl } = require('./media')")
    .replace(/export function /g, 'function ') +
  '\nObject.assign(exports,{audioCard,audioSource,createAudioResolver})'
vm.runInNewContext(code, {
  exports: exportsObject,
  require: () => ({
    publicUrl: (value) =>
      typeof value === 'string' && /^https?:\/\//.test(value) && !value.includes('127.0.0.1')
  }),
  URL,
  document,
  HTMLAudioElement: { [Symbol.hasInstance]: (el) => el?.tagName === 'AUDIO' },
  setTimeout,
  clearTimeout,
  console
})
const { audioCard, audioSource, createAudioResolver } = exportsObject
function fixture(html) {
  document.body.innerHTML = html
  return document.body.firstElementChild
}
async function run() {
  let card = fixture(
    '<div data-controller="audio-player" data-audio-player-preview-url-value="https://assets.mixkit.co/music/738/738.mp3"><button aria-label="play"></button></div>'
  )
  assert.equal(audioCard(card.firstElementChild), card)
  assert.equal(
    await createAudioResolver().resolve(card),
    'https://assets.mixkit.co/music/738/738.mp3'
  )
  card = fixture(
    '<div class="custom-player"><audio><source src="/sample.flac"></audio><button>Play</button></div>'
  )
  assert.equal(audioCard(card.lastElementChild), card)
  assert.equal(audioSource(card), 'https://example.com/sample.flac')
  card = fixture('<a href="/sample.opus">Listen</a>')
  assert.equal(audioCard(card), card)
  assert.equal(audioSource(card), 'https://example.com/sample.opus')
  card = fixture('<article><img src="/cover.jpg"><video src="/movie.mp4"></video></article>')
  assert.equal(audioCard(card.firstElementChild), null)
  assert.equal(audioCard(card.lastElementChild), null)
  fixture(
    '<div data-aural-card><a data-cy="item-detail-link" href="/music/one">One</a><button data-selection-play aria-label="Play"></button></div><div data-aural-card><a data-cy="item-detail-link" href="/music/two">Two</a><button data-selection-play aria-label="Play"></button></div><audio src="https://cdn.example.com/previous.m4a"></audio>'
  )
  const [one, two] = document.querySelectorAll('[data-aural-card]')
  const shared = document.querySelector('audio')
  const resolver = createAudioResolver()
  assert.equal(resolver.cached(two), '', 'Never use another track’s shared player source')
  one.querySelector('button').onclick = () => {
    shared.src = 'https://cdn.example.com/one.m4a'
    shared.dispatchEvent(new window.Event('playing', { bubbles: true }))
  }
  assert.equal(await resolver.resolve(one), 'https://cdn.example.com/one.m4a')
  assert.equal(resolver.cached(one), 'https://cdn.example.com/one.m4a')
  assert.equal(resolver.cached(two), '')
  one.querySelector('a').setAttribute('href', '/music/recycled')
  assert.equal(resolver.cached(one), '', 'Virtualized rows must not retain an old source')
  const pending = resolver.resolve(two)
  resolver.cancel()
  await assert.rejects(pending, /preview is not available/)
  // Pixabay preloads multiple tracks: only the one that actually plays is used.
  fixture(
    '<div class="audioRow--test"><a class="title--test" href="/music/track">Track</a><button class="playOverlay--test"></button></div><audio src="https://cdn.example.com/preloaded.mp3"></audio><audio src="https://cdn.example.com/actual.mp3"></audio>'
  )
  card = document.body.firstElementChild
  card.querySelector('button').onclick = () => {
    const actual = document.querySelectorAll('audio')[1]
    actual.src = actual.getAttribute('src')
    actual.dispatchEvent(new window.Event('playing', { bubbles: true }))
  }
  assert.equal(await resolver.resolve(card), 'https://cdn.example.com/actual.mp3')
  fixture('<div data-audio-src="http://127.0.0.1/private.mp3"></div>')
  assert.equal(audioSource(document.body.firstElementChild), '')
  card = fixture(
    '<div class="bw-player" data-mp3="https://cdn.freesound.org/previews/883/883532_17398983-lq.mp3" data-title="Foghorn"></div>'
  )
  assert.equal(audioCard(card), card)
  assert.match(await resolver.resolve(card), /883532_17398983-lq.mp3$/)
  console.log(
    'PASS: Mixkit, native/hidden audio, direct Opus/FLAC, Envato shared player, Pixabay preloads, row recycling, cancellation, private URL rejection, image/video isolation.'
  )
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
