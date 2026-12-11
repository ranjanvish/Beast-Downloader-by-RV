'use strict'
const { app, BrowserWindow, protocol } = require('electron')
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'batch-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
])
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
app.setPath('userData', path.join(__dirname, 'profile'))
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
app
  .whenReady()
  .then(async () => {
    protocol.handle('batch-media', async (request) => {
      const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixture.json')))
      const bytes = fs.readFileSync(fixture.rows[0].filePath)
      const range = /bytes=(\d+)-(\d*)/.exec(request.headers.get('range') || '')
      const start = range ? Number(range[1]) : 0,
        end = range?.[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1
      const headers = {
        'Access-Control-Allow-Origin': '*',
        'Content-Type': 'video/mp4',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(end - start + 1)
      }
      if (range) {
        headers['Content-Range'] = `bytes ${start}-${end}/${bytes.length}`
      }
      return new Response(bytes.subarray(start, end + 1), { status: range ? 206 : 200, headers })
    })
    const win = new BrowserWindow({
      show: false,
      width: 1440,
      height: 1050,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        offscreen: true
      }
    })
    const errors = []
    win.webContents.on('console-message', (e) => {
      if (e.level === 'error') {
        errors.push(e.message)
      }
    })
    const js = (s) => win.webContents.executeJavaScript(s, true)
    const wait = async (s) => {
      for (let i = 0; i < 180; i++) {
        if (await js(s)) {
          return
        }
        await sleep(100)
      }
      throw new Error(`Timed out: ${s} ${errors.join(';')}`)
    }
    await win.loadFile(path.join(__dirname, 'index.html'))
    await wait(`document.querySelector('[data-media-kind="video"]')`)
    assert.equal(await js(`document.querySelectorAll('.quick-download-controls').length`), 1)
    await js(
      `document.querySelector('[data-media-kind="video"] [data-ui="media-preview"]').click()`
    )
    await wait(`document.querySelector('video')?.readyState>=2`)
    await wait(
      `document.querySelector('video').currentTime>0 && !document.querySelector('video').paused`
    )
    await js(`document.querySelector('video').pause()`)
    const dialog = `document.querySelector('.beast-preview-dialog')`
    assert.equal(
      await js(`document.querySelector('[data-media-kind="video"] details').open`),
      false
    )
    assert.equal(await js(`${dialog}.querySelectorAll('.quick-download-controls').length`), 1)
    assert.equal(await js(`${dialog}.querySelectorAll('input[type="range"]').length`), 3)
    await js(`document.querySelector('video').currentTime=2`)
    await wait(`Math.abs(document.querySelector('video').currentTime-2)<.01`)
    await js(
      `(()=>{const e=document.querySelector('.beast-seek-track'),r=e.getBoundingClientRect();e.dispatchEvent(new PointerEvent('pointermove',{clientX:r.left+r.width*.75,clientY:r.top+10,bubbles:true,pointerType:'mouse'}))})()`
    )
    await wait(`document.querySelector('.beast-hover-frame video')`)
    await wait(
      `(()=>{const img=document.querySelector('.beast-hover-frame video');if(!img || img.readyState<2 || img.seeking || Math.abs(img.currentTime-9)>.01)return false;const c=document.createElement('canvas');c.width=c.height=1;const ctx=c.getContext('2d');ctx.drawImage(img,0,0,1,1);return ctx.getImageData(0,0,1,1).data[1]>60})()`
    )
    await sleep(150)
    fs.writeFileSync(path.join(__dirname, 'preview-hover.png'), (await win.capturePage()).toPNG())
    assert.ok(await js(`Math.abs(document.querySelector('video').currentTime-2)<.01`))
    assert.ok(
      await js(`document.querySelector('.beast-hover-frame time').textContent.includes('09.')`)
    )
    await js(
      `document.querySelector('video').playbackRate=1.5;document.querySelector('video').volume=.4;document.querySelector('video').muted=true;const quality=document.querySelector('.beast-playback-settings select');quality.value='high';quality.dispatchEvent(new Event('change',{bubbles:true}))`
    )
    await wait(
      `document.querySelector('video').readyState>=2 && Math.abs(document.querySelector('video').currentTime-2)<.01 && document.querySelector('video').src.includes('quality=high')`
    )
    assert.equal(await js(`document.querySelector('video').playbackRate`), 1.5)
    assert.equal(await js(`document.querySelector('video').paused`), true)
    assert.equal(await js(`document.querySelector('video').muted`), true)
    await js(
      `document.querySelector('video').muted=false;document.querySelector('video').playbackRate=1;document.querySelector('video').currentTime=0`
    )
    const key = async (k, shift = false) =>
      js(
        `document.querySelector('video').dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(k)},shiftKey:${shift},bubbles:true,cancelable:true}))`
      )
    await key(' ')
    await wait(`document.querySelector('video').currentTime>0.1`)
    await key(' ')
    assert.equal(await js(`document.querySelector('video').paused`), true)
    await js(`document.querySelector('video').currentTime=2`)
    await key('ArrowRight')
    assert.ok(await js(`Math.abs(document.querySelector('video').currentTime-7)<.2`))
    await key('ArrowLeft', true)
    assert.ok(await js(`document.querySelector('video').currentTime<.1`))
    await key('m')
    assert.equal(await js(`document.querySelector('video').muted`), true)
    const input = async (label, value) => {
      await js(
        `(()=>{const e=${dialog}.querySelector('[aria-label="${label}"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`
      )
      await sleep(80)
    }
    await input('Trim start slider', '2000')
    assert.ok(await js(`Math.abs(document.querySelector('video').currentTime-2)<.1`))
    await js(
      `${dialog}.querySelector('[aria-label="Trim start slider"]').dispatchEvent(new PointerEvent('pointerup',{bubbles:true}))`
    )
    await wait(`window.fixture.rows.find(r=>r.kind==='video').options.start==='00:00:02.000'`)
    await input('Trim end slider', '3000')
    await js(
      `${dialog}.querySelector('[aria-label="Trim end slider"]').dispatchEvent(new PointerEvent('pointerup',{bubbles:true}))`
    )
    await wait(`window.fixture.rows.find(r=>r.kind==='video').options.end==='00:00:03.000'`)
    await js(
      `Array.from(${dialog}.querySelectorAll('button')).find(b=>b.textContent==='Play selected range').click()`
    )
    await wait(`document.querySelector('video').currentTime>2.1`)
    await wait(
      `document.querySelector('video').paused && Math.abs(document.querySelector('video').currentTime-3)<.1`
    )
    await js(`document.querySelector('video').currentTime=2.5`)
    await js(
      `Array.from(${dialog}.querySelectorAll('button')).find(b=>b.textContent==='Set start here').click()`
    )
    await wait(`window.fixture.rows.find(r=>r.kind==='video').options.start==='00:00:02.500'`)
    await js(`${dialog}.querySelector('.quick-row-actions button').click()`)
    await wait('window.downloads?.length===1')
    assert.deepEqual(await js('window.downloads[0]'), {
      start: '00:00:02.500',
      end: '00:00:03.000'
    })
    await input('End time', '1')
    await js(
      `${dialog}.querySelector('[aria-label="End time"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`
    )
    await wait(`${dialog}.querySelector('[role="alert"]')`)
    assert.equal(
      await js(`window.fixture.rows.find(r=>r.kind==='video').options.end`),
      '00:00:03.000'
    )
    await js(`${dialog}.querySelector('[data-ui="trim-editor"] button').click()`)
    await wait(`window.fixture.rows.find(r=>r.kind==='video').options.start===''`)
    const marker = (label) =>
      `Array.from(${dialog}.querySelectorAll('button')).find(b=>b.textContent==='${label}')`
    await js(`document.querySelector('video').currentTime=7.761`)
    await wait(`!${marker('Set start here')}.disabled`)
    await js(`${marker('Set start here')}.click()`)
    await wait(`window.fixture.rows[0].options.start==='00:00:07.761'`)
    await js(`document.querySelector('video').currentTime=4.902`)
    await wait(
      `document.querySelector('video').currentTime===4.902 && !${marker('Set end here')}.disabled`
    )
    await js(`${marker('Set end here')}.click()`)
    await wait(
      `window.fixture.rows[0].options.start==='00:00:00.000' && window.fixture.rows[0].options.end==='00:00:04.902'`
    )
    assert.equal(await js(`${dialog}.querySelector('[role="alert"]')!==null`), false)
    await js(`document.querySelector('video').currentTime=8.123`)
    await wait(`!${marker('Set start here')}.disabled`)
    await js(`${marker('Set start here')}.click()`)
    await wait(
      `window.fixture.rows[0].options.start==='00:00:08.123' && window.fixture.rows[0].options.end==='00:00:12.000'`
    )
    await js(`document.querySelector('video').currentTime=0`)
    await wait(`${marker('Set end here')}.disabled`)
    await js(`document.querySelector('video').currentTime=12`)
    await wait(`${marker('Set start here')}.disabled`)
    await js(`${dialog}.querySelector('[data-ui="trim-editor"] button').click()`)
    await wait(`window.fixture.rows[0].options.start===''`)
    await sleep(300)
    fs.writeFileSync(
      path.join(__dirname, 'preview-editor-wide.png'),
      (await win.capturePage()).toPNG()
    )
    win.setSize(640, 900)
    await sleep(400)
    assert.ok(await js(`${dialog}.scrollWidth<=${dialog}.clientWidth+1`))
    fs.writeFileSync(
      path.join(__dirname, 'preview-editor-compact.png'),
      (await win.capturePage()).toPNG()
    )
    await js(`${dialog}.querySelector('button[data-slot="dialog-close"]').click()`)
    await wait(`!${dialog}`)
    assert.equal(await js(`document.querySelectorAll('video,audio').length`), 0)
    assert.deepEqual(errors, [])
    console.log(
      'PASS: preview-only controls, native playback, keyboard seek/pause/mute, slider seeking, persisted trims, selected-range stop, mark start/end, crossed markers, endpoint protection, exact download range, invalid input, reset, compact layout, cleanup'
    )
    app.quit()
  })
  .catch((e) => {
    console.error(e)
    app.exit(1)
  })
