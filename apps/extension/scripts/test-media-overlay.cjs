'use strict'
const fs = require('node:fs'),
  vm = require('node:vm'),
  path = require('node:path'),
  assert = require('node:assert/strict'),
  { stripTypeScriptTypes } = require('node:module'),
  { parseHTML } = require('linkedom')
const { document, window } = parseHTML(
  '<html><body><video src="https://example.com/video.mp4"></video><img src="https://example.com/image.jpg"><div data-audio-src="https://example.com/music.mp3"><span>Music</span></div></body></html>'
)
Object.defineProperty(document, 'baseURI', { value: 'https://example.com/page' })
window.HTMLElement.prototype.getBoundingClientRect = () => ({
  width: 320,
  height: 180,
  top: 100,
  bottom: 280,
  left: 100,
  right: 420
})
let shadow
const attach = window.HTMLElement.prototype.attachShadow
window.HTMLElement.prototype.attachShadow = function (o) {
  shadow = attach.call(this, o)
  return shadow
}
let startup
const frames = [],
  messages = [],
  listeners = [],
  storageListeners = []
const event = () => ({
  addListener: (f) => listeners.push(f),
  removeListener: (f) => {
    const i = listeners.indexOf(f)
    if (i >= 0) {
      listeners.splice(i, 1)
    }
  }
})
const context = {
  document,
  window,
  Element: window.Element,
  HTMLImageElement: window.HTMLImageElement,
  HTMLMediaElement: { [Symbol.hasInstance]: (e) => /^(AUDIO|VIDEO)$/.test(e?.tagName) },
  HTMLVideoElement: { [Symbol.hasInstance]: (e) => e?.tagName === 'VIDEO' },
  HTMLAudioElement: { [Symbol.hasInstance]: (e) => e?.tagName === 'AUDIO' },
  MutationObserver: window.MutationObserver,
  URL,
  location: { href: 'https://example.com/page', origin: 'https://example.com' },
  innerWidth: 1280,
  innerHeight: 800,
  getComputedStyle: () => ({ visibility: 'visible', backgroundImage: 'none' }),
  requestAnimationFrame: (f) => {
    frames.push(f)
    return frames.length
  },
  setTimeout,
  clearTimeout,
  console
}
context.browser = {
  storage: {
    local: { get: async () => ({ floatingButtons: true }) },
    onChanged: { addListener: (f) => storageListeners.push(f), removeListener: () => {} }
  },
  runtime: {
    id: 'fixture',
    getManifest: () => ({ version: 'test' }),
    onMessage: event(),
    sendMessage: async (m) => {
      messages.push(m)
      return { hidden: false, ok: true }
    }
  }
}
context.Audio = class {
  constructor() {
    this.duration = 98.125
    this.listeners = {}
  }
  addEventListener(t, f) {
    this.listeners[t] = f
  }
  removeEventListener(t) {
    delete this.listeners[t]
  }
  removeAttribute() {}
  load() {}
  set src(_v) {
    queueMicrotask(() => this.listeners.loadedmetadata?.())
  }
}
const loaded = {}
function load(name) {
  if (name === '../lib/media' || name === './media') {
    return { publicUrl: (v) => typeof v === 'string' && /^https?:\/\//.test(v) }
  }
  const file = path.resolve(__dirname, '../lib', `${path.basename(name)}.ts`)
  if (loaded[file]) {
    return loaded[file]
  }
  const exports = {}
  let text = stripTypeScriptTypes(fs.readFileSync(file, 'utf8'))
  const names = [...text.matchAll(/export function (\w+)/g)].map((m) => m[1])
  text = text
    .replace(/import \{([^}]+)\} from '([^']+)'/g, 'const {$1} = require("$2")')
    .replace(/export function /g, 'function ')
  vm.runInNewContext(`${text}\nObject.assign(exports,{${names.join(',')}})`, {
    ...context,
    exports,
    require: load
  })
  loaded[file] = exports
  return exports
}
const code = stripTypeScriptTypes(
  fs.readFileSync(path.join(__dirname, '../entrypoints/media-overlay.ts'), 'utf8')
)
  .replace(/import \{([^}]+)\} from '([^']+)'/g, 'const {$1} = require("$2")')
  .replace('export default ', '')
vm.runInNewContext(code, {
  ...context,
  require: load,
  defineUnlistedScript: (fn) => {
    startup = fn()
  }
})
const flush = async () => {
  await new Promise((r) => setImmediate(r))
  while (frames.length) {
    frames.shift()()
  }
  await new Promise((r) => setImmediate(r))
}
function trusted(el, type) {
  const e = new window.Event(type, { bubbles: true, composed: true })
  Object.defineProperty(e, 'isTrusted', { value: true })
  e.clientX = 150
  e.clientY = 150
  el.dispatchEvent(e)
}
;(async () => {
  await startup
  await flush()
  assert.equal(shadow.querySelectorAll('.actions').length, 1)
  const img = document.querySelector('img')
  document.elementsFromPoint = () => [img]
  trusted(img, 'pointerover')
  await flush()
  assert.equal(shadow.querySelectorAll('.actions').length, 2)
  trusted(shadow.querySelector('.hide'), 'click')
  await flush()
  assert.equal(shadow.querySelectorAll('.actions').length, 0)
  assert.ok(messages.some((m) => m.type === 'overlay-hide-here'))
  listeners[0]({ type: 'tab-overlay-state', hidden: false })
  await flush()
  const card = document.querySelector('[data-audio-src]')
  document.elementsFromPoint = () => [card]
  trusted(card, 'pointerover')
  await flush()
  const button = shadow.querySelector('[aria-label="Download audio with Beast"]')
  assert.ok(button)
  trusted(button, 'click')
  await flush()
  assert.ok(
    messages.some(
      (m) =>
        m.type === 'open-media' &&
        m.kind === 'audio' &&
        m.target === 'https://example.com/music.mp3' &&
        m.duration === 98.125
    )
  )
  storageListeners[0]({ floatingButtons: { newValue: false } }, 'local')
  assert.equal(document.getElementById('beast-media-overlay'), null)
  console.log(
    'PASS: image/video/audio overlays, exact Audio handoff, Hide/Show without refresh and global Off cleanup.'
  )
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
