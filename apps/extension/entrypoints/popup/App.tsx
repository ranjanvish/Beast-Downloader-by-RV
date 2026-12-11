import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { openDownloadWindow } from '../../lib/download-window'
import { formatDuration, readAudioDuration } from '../../lib/duration'
import { imageBlob, makeZip, safeName, scanPage } from '../../lib/images'
import {
  appHealth,
  appRequest,
  type Format,
  type Info,
  language,
  type Media,
  publicUrl
} from '../../lib/media'
import { ImageSizes } from './ImageSizes'
import './App.css'

function bytesLabel(bytes: number) {
  const unit = bytes >= 1_000_000 ? 'MB' : 'KB'
  return (
    (bytes / (unit === 'MB' ? 1_000_000 : 1000)).toLocaleString(undefined, {
      maximumFractionDigits: 3
    }) +
    ' ' +
    unit
  )
}
function trackSize(track: Format) {
  if (track.filesize && Number.isSafeInteger(track.filesize)) {
    return bytesLabel(track.filesize)
  }
  return track.filesize_approx
    ? `Estimated ${bytesLabel(track.filesize_approx)}`
    : 'Source size unavailable'
}
interface PreparedImage {
  name: string
  blob: Blob
  target: string
}
export default function App() {
  const [tabId, setTabId] = useState<number>(),
    [url, setUrl] = useState(''),
    [mode, setMode] = useState('video')
  const [media, setMedia] = useState<Media[]>([]),
    [info, setInfo] = useState<Info>(),
    [videoId, setVideo] = useState(''),
    [audioId, setAudio] = useState('')
  const [checks, setChecks] = useState<{
    key: string
    until: number
    items: { id: string; available: boolean; bytes?: number }[]
  }>()
  const [checkEpoch, setCheckEpoch] = useState(0)
  const checkKey = JSON.stringify([info?.ticket, videoId, audioId, checkEpoch])
  useEffect(() => {
    setChecks(undefined)
    if (!info) {
      return
    }
    let active = true
    const ids = [...new Set([videoId, audioId].filter((id) => id && id !== 'none'))]
    const timer = setTimeout(() => {
      void appRequest('/beast/preflight', { ticket: info.ticket, ids })
        .then((result) => {
          if (active) {
            setChecks({ key: checkKey, until: Date.now() + 60_000, items: result.checks || [] })
          }
        })
        .catch(() => {
          if (active) {
            setChecks({ key: checkKey, until: Date.now() + 60_000, items: [] })
          }
        })
    }, 350)
    const expiry = setTimeout(() => {
      if (active) {
        setChecks(undefined)
      }
    }, 61_000)
    return () => {
      active = false
      clearTimeout(timer)
      clearTimeout(expiry)
    }
  }, [checkKey, info, videoId, audioId])
  const checked = checks?.key === checkKey && checks.until > Date.now() ? checks.items : []
  const measured = (f: Format) => ({
    ...f,
    filesize: checked.find((c) => c.id === f.format_id)?.bytes || f.filesize
  })
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [bitrate, setBitrate] = useState('320'),
    [clip, setClip] = useState(false),
    [start, setStart] = useState('0'),
    [end, setEnd] = useState('10')
  const [selected, setSelected] = useState<string[]>([]),
    [output, setOutput] = useState('original'),
    [zip, setZip] = useState(false)
  const [downloadSubs, setDownloadSubs] = useState(false)
  const [failed, setFailed] = useState<string[]>([])

  const [prepared, setPrepared] = useState<{
    key: string
    files: PreparedImage[]
    archive?: Blob
  } | null>(null)
  const [folder, setFolder] = useState('')
  useEffect(() => {
    void appRequest('/beast/folder', {})
      .then((r) => setFolder(r.folder || ''))
      .catch(() => {})
  }, [])
  const saveInFolder = async (blob: Blob, filename: string) => {
    const stem = safeName(filename.replace(/\.[^.]+$/, ''))
    const result = await appRequest(`/beast/save-file/${encodeURIComponent(stem)}`, blob)
    setFolder(result.folder || '')
  }
  const [tabHidden, setTabHidden] = useState<boolean | null>(null)
  useEffect(() => {
    if (tabId === undefined) {
      return
    }
    let active = true
    const key = `overlay-hidden:${tabId}`
    const changed = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area === 'session' && key in changes) {
        setTabHidden(!!changes[key].newValue)
      }
    }
    browser.storage.onChanged.addListener(changed)
    void browser.storage.session.get(key).then((state) => {
      if (active) {
        setTabHidden(!!state[key])
      }
    })
    return () => {
      active = false
      browser.storage.onChanged.removeListener(changed)
    }
  }, [tabId])
  const [floating, setFloating] = useState(false)
  const [editorMp4, setEditorMp4] = useState(true)
  const [forceMp3, setForceMp3] = useState(false)
  const [embedAudioCover, setEmbedAudioCover] = useState(true)
  const [elapsed, setElapsed] = useState(0)
  const [errorState, setErrorState] = useState(false)

  const [imageVariant, setImageVariant] = useState<Record<string, string>>({})
  const [health, setHealth] = useState('App connection not checked yet.')
  useEffect(() => {
    if (!busy) {
      return
    }
    setElapsed(0)
    void browser.storage.local.set({ busyUntil: Date.now() + 120_000 })
    const timer = setInterval(() => {
      setElapsed((v) => v + 1)
      void browser.storage.local.set({ busyUntil: Date.now() + 120_000 })
    }, 1000)
    return () => clearInterval(timer)
  }, [busy])
  useEffect(() => {
    let active = true
    const refresh = async () => {
      const settings = await browser.storage.local.get('floatingButtons')
      if (active) {
        setFloating(settings.floatingButtons !== false)
      }
    }
    const changed = () => {
      void refresh().catch(() => {})
    }
    changed()
    browser.permissions.onAdded.addListener(changed)
    browser.permissions.onRemoved.addListener(changed)
    browser.storage.onChanged.addListener(changed)
    return () => {
      active = false
      browser.permissions.onAdded.removeListener(changed)
      browser.permissions.onRemoved.removeListener(changed)
      browser.storage.onChanged.removeListener(changed)
    }
  }, [])
  const duration = info?.duration || 0
  const validClip =
    !clip ||
    (start.trim() !== '' &&
      end.trim() !== '' &&
      Number(start) >= 0 &&
      Number(end) > Number(start) &&
      (!duration || Number(end) <= duration))
  const showInfo = useCallback(async (raw: Info, sourceUrl: string) => {
    const params = new URLSearchParams(location.search)
    const matchingSource = params.get('target') === sourceUrl
    const hint = matchingSource ? Number(params.get('duration')) : 0
    let sourceDuration =
      raw.duration && Number.isFinite(raw.duration) && raw.duration > 0
        ? raw.duration
        : hint > 0 && Number.isFinite(hint)
          ? hint
          : undefined
    if (
      !sourceDuration &&
      raw.formats.some((f) => f.vcodec === 'none') &&
      /\.(m4a|mp3|aac|wav|flac|ogg|opus)(?:[?#]|$)/i.test(sourceUrl)
    ) {
      sourceDuration = await readAudioDuration(sourceUrl)
    }
    const titleHint = matchingSource ? params.get('title') : null
    const sourceTitle =
      titleHint &&
      titleHint !== 'Audio' &&
      /\.(m4a|mp3|aac|wav|flac|ogg|opus)(?:[?#]|$)/i.test(sourceUrl)
        ? titleHint
        : raw.title
    // Extractors can expose the same rendition through multiple transports.
    const renditions = new Map<string, Format>()
    for (const f of raw.formats) {
      const key = JSON.stringify([
        f.ext,
        f.width,
        f.height,
        f.fps,
        f.vcodec,
        f.acodec,
        f.language,
        f.format_note?.match(/original|descriptive|dubbed/gi),
        f.filesize || Math.round(f.tbr || 0) || f.filesize_approx || f.format_id
      ])
      const previous = renditions.get(key)
      if (!previous || (f.protocol === 'https' && previous.protocol !== 'https')) {
        renditions.set(key, f)
      }
    }
    const result = {
      ...raw,
      duration: sourceDuration,
      title: sourceTitle,
      formats: [...renditions.values()]
    }
    setInfo(result)
    setStart('0')
    if (publicUrl(result.thumbnail)) {
      const cover = result.thumbnail
      setSelected((previous) => [...new Set([cover, ...previous])])
    }
    const videos = result.formats
      .filter((f) => f.vcodec && f.vcodec !== 'none')
      .sort(
        (a, b) =>
          (b.height || 0) - (a.height || 0) ||
          Number(b.protocol === 'https') - Number(a.protocol === 'https')
      )
    const audios = audioFormats(result)
    const resolution = (f: (typeof videos)[number]) =>
      f.width && f.height ? Math.min(f.width, f.height) : f.height || f.width || 0
    const eligible = videos
      .filter((f) => resolution(f) > 0 && resolution(f) <= 1080)
      .sort((a, b) => resolution(b) - resolution(a) || (b.tbr || 0) - (a.tbr || 0))
    setVideo(eligible[0]?.format_id || videos[0]?.format_id || '')
    setForceMp3(false)
    setAudio(
      (audios.find((f) => /original/i.test(f.format_note || '')) || audios[0])?.format_id ||
        (videos.length ? 'none' : '')
    )
    setEnd(String(Math.min(result.duration || 10, 10)))
    setMessage('Choose the source quality and audio language below.')
  }, [])
  useEffect(() => {
    void (async () => {
      try {
        const param = new URLSearchParams(location.search)

        const id = Number(param.get('tab'))
        const tab = id
          ? await browser.tabs.get(id)
          : (await browser.tabs.query({ active: true, currentWindow: true }))[0]
        setTabId(tab?.id)
        if (param.get('unresolved') === '1') {
          setErrorState(true)
          setMessage(
            'The clicked media has no readable link yet. Open that individual post/reel, play it, and click Download again. A feed/homepage is not a video URL. You can also enable network detection and Rescan.'
          )
          return
        }
        if (param.get('auto') === '1') {
          setMessage('Starting Beast…')
          await browser.runtime.sendMessage({ type: 'start-desktop' })
          const connected = await appHealth()
          setHealth(`Connected to Beast ${connected.appVersion || ''}`)
        }
        const target = param.get('target') || tab?.url || ''
        if (publicUrl(target)) {
          setUrl(target)
          const poster = param.get('poster')
          if (param.get('kind') === 'video') {
            setMedia([
              { url: target, kind: 'video' },
              ...(publicUrl(poster) ? [{ url: poster, kind: 'image' as const }] : [])
            ])
            if (publicUrl(poster)) {
              setSelected([poster])
            }
          }
          if (param.get('kind') === 'audio') {
            setMode('audio')
            setMedia([{ url: target, kind: 'audio', title: param.get('title') || undefined }])
          }
          if (param.get('kind') === 'image') {
            setMode('images')
            let variants: { url: string; width?: number }[] = []
            try {
              const parsed = JSON.parse(param.get('variants') || '[]')
              if (Array.isArray(parsed)) {
                variants = parsed.filter((v) => publicUrl(v?.url)).slice(0, 20)
              }
            } catch {
              /* Ignore invalid page hints. */
            }
            setMedia([
              { url: target, kind: 'image', variants, title: param.get('title') || undefined }
            ])
            setSelected([target])
          } else if (param.get('auto') === '1') {
            setBusy(true)
            setMessage('Reading available qualities and audio languages…')
            try {
              await showInfo(await appRequest('/beast/info', { url: target }, setMessage), target)
            } catch (error) {
              setErrorState(true)
              setMessage(
                error instanceof Error
                  ? error.message
                  : 'Could not analyze this media. Try the page URL or enable network detection.'
              )
            } finally {
              setBusy(false)
            }
          }
        } else {
          setMessage('Open a public website first.')
        }
      } catch {
        setErrorState(true)
        setMessage(
          'Could not connect to Beast. Open it once to register the browser launcher, then retry.'
        )
      }
    })()
  }, [showInfo])
  const run = async (job: () => Promise<void>) => {
    setBusy(true)
    setErrorState(false)
    setMessage('Working…')
    try {
      await job()
    } catch (e) {
      setErrorState(true)
      setMessage(e instanceof Error ? e.message : 'Operation failed.')
    } finally {
      setBusy(false)
    }
  }
  const scan = () =>
    run(async () => {
      if (tabId === undefined) {
        throw new Error('No source tab.')
      }
      setMessage('Fetching images and media from this page…')
      const found = await scanPage(tabId)
      const captured: Media[] = await browser.runtime.sendMessage({ type: 'captured', tabId })
      const all = [...found, ...captured]
      setMedia(all.filter((m, i) => all.findIndex((x) => x.url === m.url) === i))
      setMessage(
        all.length
          ? `Scan complete: ${all.length} source(s) found. Scroll or play media, then Rescan for more.`
          : 'No readable media found. Open the individual post, play the video or scroll images into view, then retry.'
      )
    })
  const analyze = () =>
    run(async () => {
      setInfo(undefined)
      const result = await appRequest('/beast/info', { url }, setMessage)
      await showInfo(result, url)
    })
  const toggleFloating = () =>
    void run(async () => {
      if (!floating) {
        const granted = await browser.permissions.request({
          origins: ['http://*/*', 'https://*/*']
        })
        if (!granted) {
          throw new Error(
            'Website access is needed to show download buttons. Right-click remains available.'
          )
        }
      }
      await browser.runtime.sendMessage({ type: 'overlay', enabled: !floating })
      setFloating(!floating)
      setMessage(
        floating
          ? 'Floating download buttons are off.'
          : 'Floating buttons enabled. Video/audio buttons appear on visible players; hover over an image for its button. Reload a page if needed.'
      )
    })
  const capture = () => {
    void run(async () => {
      setMessage('Approve website access in your browser to continue.')
      const granted = await browser.permissions.request({ origins: ['http://*/*', 'https://*/*'] })
      if (!granted) {
        throw new Error('Permission was not granted. Page scan remains available.')
      }
      await browser.runtime.sendMessage({ type: 'capture', tabId })
      setMessage(
        'Detection armed for this tab. Play the media, then Rescan. Site permission can be revoked below.'
      )
    })
  }
  const revoke = () =>
    run(async () => {
      const granted = await browser.permissions.getAll()
      await browser.runtime.sendMessage({ type: 'overlay', enabled: false })
      setFloating(false)
      await browser.permissions.remove({
        origins: (granted.origins || []).filter((o) => o !== 'http://127.0.0.1/*')
      })
      await browser.runtime.sendMessage({ type: 'clear', tabId })
      setMedia([])
      setInfo(undefined)
      setMessage('Optional website access revoked and this tab’s capture cleared.')
    })
  const download = () =>
    run(async () => {
      if (!info) {
        throw new Error('Analyze first.')
      }
      const result = await appRequest('/beast/download', {
        ticket: info.ticket,
        videoId,
        audioId,
        type: mode === 'audio' ? 'audio' : 'video',
        bitrate: mode === 'audio' && forceMp3 ? Number(bitrate) || 320 : 0,
        embedAudioCover: mode === 'audio' && embedAudioCover,
        editorCompatible: mode === 'video' && editorMp4,
        downloadSubs,
        start: clip ? Number(start) : 0,
        end: clip ? Number(end) : 0
      })
      if (result.queued) {
        setMessage('Added to Beast Downloader. Progress, pause and retry are in the desktop app.')
        setInfo(undefined)
      }
    })
  const cover: Media | undefined = publicUrl(info?.thumbnail)
    ? {
        url: info.thumbnail,
        kind: 'image',
        title: info.title,
        variants: (info.thumbnails || []).filter(
          (v, i, list) => publicUrl(v.url) && list.findIndex((x) => x.url === v.url) === i
        )
      }
    : undefined
  const images = (
    cover
      ? [
          cover,
          ...media.filter(
            (m) =>
              m.url !== cover.url && m.url !== new URLSearchParams(location.search).get('poster')
          )
        ]
      : media
  ).filter((m) => m.kind === 'image')
  const imageKey = JSON.stringify([selected, imageVariant, output, zip, media, info?.ticket])
  const currentImageKey = useRef(imageKey)
  currentImageKey.current = imageKey
  const autoPreparedKey = useRef('')
  const ready = prepared?.key === imageKey ? prepared : null
  // biome-ignore lint/correctness/useExhaustiveDependencies: Invalidate prepared bytes whenever their full identity changes.
  useEffect(() => {
    setPrepared(null)
    setFailed([])
  }, [imageKey])
  const savePrepared = () =>
    void run(async () => {
      if (!ready) {
        return
      }
      if (ready.archive) {
        await saveInFolder(ready.archive, `images-${Date.now()}.zip`)
      } else {
        for (let i = 0; i < ready.files.length; i++) {
          const file = ready.files[i]
          try {
            await saveInFolder(file.blob, file.name)
          } catch (error) {
            setPrepared({ ...ready, files: ready.files.slice(i) })
            throw error
          }
        }
      }
      setPrepared(null)
      setMessage('Saved to your Beast download folder.')
    })
  const saveImages = (retry = false, automatic = false) => {
    const urls = retry ? failed : selected.filter((u) => images.some((m) => m.url === u))
    void run(async () => {
      if (!urls.length) {
        throw new Error('Select at least one image.')
      }
      if (urls.length > 100) {
        throw new Error('Select up to 100 images per batch.')
      }
      const choices = (url: string) => [imageVariant[url] || url].filter(publicUrl)
      const origins = [...new Set(urls.flatMap(choices).map((u) => `${new URL(u).origin}/*`))]
      const alreadyAllowed = await browser.permissions.contains({ origins })
      const allowed =
        alreadyAllowed || (!automatic && (await browser.permissions.request({ origins })))
      if (!allowed) {
        if (currentImageKey.current === imageKey) {
          setFailed(urls)
        }
        throw new Error(
          'Image-host access is needed. Click Check exact size to allow access and prepare the image.'
        )
      }
      const files: PreparedImage[] = []
      const errors: string[] = []
      let total = 0,
        success = 0,
        fallback = 0
      const failures: string[] = []
      for (const [i, target] of urls.entries()) {
        if (currentImageKey.current !== imageKey) {
          return
        }
        setMessage(`Measuring image ${i + 1} of ${urls.length}…`)
        try {
          let blob: Blob | undefined
          let lastError: unknown
          const candidates = choices(target)
          for (const candidate of candidates) {
            try {
              blob = await imageBlob(candidate, output)
              if (candidate !== candidates[0]) {
                fallback++
              }
              break
            } catch (error) {
              lastError = error
            }
          }
          if (!blob) {
            throw lastError || new Error('No available image source could be saved.')
          }
          total += blob.size
          if (total > 100 * 1024 * 1024) {
            throw new Error('Batch exceeds 100 MB.')
          }
          let sourceName = new URL(target).pathname.split('/').pop() || 'image'
          try {
            sourceName = decodeURIComponent(sourceName)
          } catch {
            /* Keep literal URL name. */
          }
          const title = images.find((image) => image.url === target)?.title?.trim()
          const stem = safeName(title || sourceName.replace(/\.[^.]+$/, ''))
          const ext =
            blob.type.split('/')[1]?.replace('jpeg', 'jpg').replace('svg+xml', 'svg') || 'bin'
          let name = `${stem}.${ext}`
          for (
            let n = 1;
            files.some((file) => file.name.toLowerCase() === name.toLowerCase());
            n++
          ) {
            name = `${stem} (${n}).${ext}`
          }
          files.push({ name, blob, target })
          success++
        } catch (error) {
          errors.push(target)
          failures.push(error instanceof Error ? error.message : 'Image failed.')
        }
      }
      const archive = zip && files.length ? await makeZip(files) : undefined
      if (currentImageKey.current !== imageKey) {
        return
      }
      setPrepared(files.length ? { key: imageKey, files, archive } : null)
      setFailed(errors)
      setMessage(
        `${success} image(s) ready to save. ${fallback} used an available fallback size. ${errors.length} failed. ${failures[0] || ''}`
      )
    })
  }
  const hasPickedImage = selected.some((u) => images.some((m) => m.url === u))
  const prepareCurrentImages = useEffectEvent(() => saveImages(false, true))
  useEffect(() => {
    if (
      mode !== 'images' ||
      busy ||
      ready ||
      autoPreparedKey.current === imageKey ||
      !hasPickedImage
    ) {
      return
    }
    const timer = setTimeout(() => {
      autoPreparedKey.current = imageKey
      prepareCurrentImages()
    }, 400)
    return () => clearTimeout(timer)
  }, [mode, busy, imageKey, ready, hasPickedImage])
  const pickedImages = images.filter((image) => selected.includes(image.url)).slice(0, 100)
  const sourceTracks =
    info?.formats
      .filter((f) => (mode === 'video' && f.format_id === videoId) || f.format_id === audioId)
      .map(measured) || []
  const sourceKnown =
    sourceTracks.length > 0 && sourceTracks.every((f) => (f.filesize || f.filesize_approx || 0) > 0)
  const sourceBytes = sourceTracks.reduce(
    (sum, f) => sum + (f.filesize || f.filesize_approx || 0),
    0
  )
  const sourceExact = sourceKnown && sourceTracks.every((f) => !!f.filesize)
  const selectedSeconds = clip ? Math.max(0, Number(end) - Number(start)) : duration
  const outputEstimate =
    mode === 'audio' && forceMp3 && selectedSeconds > 0
      ? (selectedSeconds * Number(bitrate) * 1000) / 8
      : clip && validClip && duration > 0 && sourceKnown && !(mode === 'video' && editorMp4)
        ? (sourceBytes * selectedSeconds) / duration
        : undefined
  const verified = (ids: string[]) =>
    ids.length > 0 && ids.every((id) => checked.some((c) => c.id === id && c.available))
  const audioReady = !!info && !!audioId && audioId !== 'none' && validClip && verified([audioId])
  const videoReady =
    !!info &&
    !!videoId &&
    !!audioId &&
    validClip &&
    verified([...new Set([videoId, ...(audioId === 'none' ? [] : [audioId])])])
  const imageReady =
    !!ready &&
    ready.files.length > 0 &&
    ready.files.length === selected.filter((u) => images.some((m) => m.url === u)).length
  const tabStatus = (tab: string) => {
    if (tab === 'images') {
      return imageReady ? 'verified' : failed.length > 0 || !images.length ? 'failed' : 'pending'
    }
    const good = tab === 'video' ? videoReady : audioReady
    const detected = !!info && (tab === 'video' ? !!videoId : !!audioId && audioId !== 'none')
    return good ? 'verified' : !detected || checks ? 'failed' : 'pending'
  }
  const sendingImages = mode === 'images'
  const canSend = sendingImages ? pickedImages.length > 0 : publicUrl(url)
  const sendToApp = () =>
    run(async () => {
      if (sendingImages) {
        await appRequest('/beast/images/import', { pageUrl: url, images: pickedImages })
        setMessage(`${pickedImages.length} selected image(s) sent to the all-in-one list.`)
      } else {
        await appRequest('/beast/batch/import', { url, kind: mode })
        setMessage(`${mode === 'audio' ? 'Audio' : 'Video'} link sent to the all-in-one list.`)
      }
    })
  return (
    <main>
      <header>
        <div className="studio-heading">
          <div className="brand">
            <img alt="" src="/icon/48.png" />
            <div>
              <h1>Download Studio</h1>
              <small>Beast Downloader by RV</small>
            </div>
          </div>

          <div className="overlay-switches">
            <button
              aria-checked={floating}
              aria-label="Floating download buttons on all sites"
              className="global-overlay"
              disabled={busy}
              onClick={toggleFloating}
              role="switch"
              title="Floating download buttons on all sites"
              type="button"
            >
              <i aria-hidden="true" />
              {floating ? 'On' : 'Off'}
            </button>
            <button
              aria-checked={floating && tabHidden === false}
              aria-label="Download buttons on this tab"
              disabled={!floating || tabHidden === null || tabId === undefined}
              onClick={() =>
                void browser.runtime
                  .sendMessage({ type: 'overlay-set-tab', tabId, hidden: !tabHidden })
                  .catch(() => setMessage('Could not change tab visibility. Try again.'))
              }
              role="switch"
              title={
                floating
                  ? 'Show or hide download buttons on this tab'
                  : 'Enable floating buttons in Connection & browser tools'
              }
              type="button"
            >
              {floating && tabHidden === false ? 'Shown' : 'Hidden'}
            </button>
          </div>
        </div>
        <fieldset aria-label="Download Studio actions" className="studio-actions">
          <button disabled={busy || tabId === undefined} onClick={scan} type="button">
            Rescan page
          </button>
          <button
            className="send-to-app"
            disabled={busy || !canSend}
            onClick={sendToApp}
            title="Send to the desktop app’s all-in-one list"
            type="button"
          >
            {sendingImages
              ? `Send images to Beast (${pickedImages.length})`
              : `Send ${mode} to Beast`}
          </button>
          {!new URLSearchParams(location.search).has('window') && (
            <button
              disabled={!tabId}
              onClick={() => {
                const query = new URLSearchParams(location.search)
                query.set('tab', String(tabId))
                void openDownloadWindow(query).catch(() =>
                  setMessage('Could not open the download window. Please try again.')
                )
              }}
              type="button"
            >
              Open download window
            </button>
          )}
        </fieldset>
      </header>
      <nav>
        {['video', 'audio', 'images'].map((x) => (
          <button aria-pressed={mode === x} key={x} onClick={() => setMode(x)} type="button">
            {x[0].toUpperCase() + x.slice(1)}{' '}
            <span
              aria-label={
                tabStatus(x) === 'verified'
                  ? 'Source checked'
                  : tabStatus(x) === 'failed'
                    ? 'Not detected or check failed'
                    : 'Not verified yet'
              }
              className={`readiness${tabStatus(x)}`}
              role="img"
              title={
                tabStatus(x) === 'verified'
                  ? 'Source checked. Availability may change.'
                  : tabStatus(x) === 'failed'
                    ? 'Not detected or availability check failed.'
                    : 'Detected; checking or awaiting file preparation.'
              }
            >
              {tabStatus(x) === 'verified' ? '✓' : tabStatus(x) === 'failed' ? '×' : '○'}
            </span>
          </button>
        ))}
      </nav>
      <div className="destination">
        <div>
          <small>Save downloads to</small>
          <strong title={folder}>{folder || 'Open Beast to connect'}</strong>
        </div>
        <button
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const r = await appRequest('/beast/folder', { choose: true })
              setFolder(r.folder || '')
              setMessage('')
            })
          }
          type="button"
        >
          Choose folder
        </button>
      </div>
      <details className="tools">
        <summary>Connection &amp; browser tools</summary>
        <p role="status">{health}</p>
        <div className="row">
          <button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const status = await appHealth()
                setHealth(
                  `Connected to Beast ${status.appVersion || ''}. Companion ${browser.runtime.getManifest().version}.`
                )
                setMessage('Connection is working. Analyze a media URL next.')
                await browser.runtime.sendMessage({ type: 'check-update' })
              })
            }
            type="button"
          >
            Check app connection / sync
          </button>
          <button disabled={busy} onClick={() => browser.runtime.reload()} type="button">
            Reload extension
          </button>
        </div>
        <p className="hint">
          After app updates, this companion checks for synced files while idle. If buttons stop
          responding, refresh the website. Use Reload extension if needed. UP means the extension
          folder needs updating. Open Beast Downloader to connect for desktop downloads.
        </p>
        <div className="row">
          <button aria-pressed={floating} disabled={busy} onClick={toggleFloating} type="button">
            {floating
              ? 'Turn off floating download buttons'
              : 'Enable Download buttons on all sites'}
          </button>
          <button disabled={busy} onClick={capture} type="button">
            Enable network media detection
          </button>
        </div>
        <details>
          <summary>Permissions & privacy</summary>
          <p>
            Floating buttons inspect visible media on permitted pages after you enable them.
            Clicking a button opens quality options; it does not start a download. You can also
            right-click an image, video or audio element. Page scans run on your click. Network
            detection requests website access and records media addresses only for tabs you arm. No
            cookies, passwords or telemetry are collected by this extension. Detection data stays in
            memory. DRM media is unsupported.
          </p>
          <button disabled={busy} onClick={revoke} type="button">
            Revoke website access & clear capture
          </button>
        </details>
      </details>
      {busy && (
        <div className="status" role="status">
          <progress aria-label="Fetching or processing media" />{' '}
          <span>
            {elapsed}s — {message}
          </span>
          <p>Keep this view open. Website lookup may take up to 100 seconds.</p>
        </div>
      )}
      {message && !busy && (
        <p className="status" role={errorState ? 'alert' : 'status'}>
          {message}
        </p>
      )}
      {mode === 'images' ? (
        <section>
          <h2>
            Images <small>({images.length})</small>
          </h2>
          {!images.length && (
            <p className="hint">
              No images in this selection. Use Rescan page to look for images on the source page.
            </p>
          )}
          <div className="gallery">
            {images.map((m) => (
              <div className="image" key={m.url}>
                <strong className="image-caption">
                  {cover?.url === m.url ? 'Video thumbnail' : 'Page image'}
                </strong>
                <input
                  aria-label={`Select image: ${m.title || m.url}`}
                  checked={selected.includes(m.url)}
                  onChange={(e) =>
                    setSelected(
                      e.target.checked ? [...selected, m.url] : selected.filter((u) => u !== m.url)
                    )
                  }
                  type="checkbox"
                />
                <img
                  alt={m.title || 'Page image'}
                  loading="lazy"
                  onLoad={(e) => {
                    const { naturalWidth: width, naturalHeight: height } = e.currentTarget
                    if (!imageVariant[m.url] && (m.width !== width || m.height !== height)) {
                      setMedia((items) =>
                        items.map((item) =>
                          item.url === m.url ? { ...item, width, height } : item
                        )
                      )
                    }
                  }}
                  referrerPolicy="no-referrer"
                  src={imageVariant[m.url] || m.url}
                />
                <div className="image-file-size">
                  {ready?.files.find((f) => f.target === m.url)
                    ? 'File size · ' +
                      bytesLabel(ready.files.find((f) => f.target === m.url)?.blob.size ?? 0)
                    : busy
                      ? 'File size · Measuring…'
                      : failed.includes(m.url)
                        ? 'File size · Retry preparation below'
                        : 'File size · Preparing automatically…'}
                </div>
                <ImageSizes
                  choose={(value) =>
                    setImageVariant((previous) => ({ ...previous, [m.url]: value }))
                  }
                  media={m}
                  selected={imageVariant[m.url]}
                />
              </div>
            ))}
          </div>

          <div className="image-toolbar">
            <fieldset aria-label="Save as" className="export-formats">
              {['original', 'png', 'jpeg', 'webp'].map((format) => (
                <button
                  aria-pressed={output === format}
                  key={format}
                  onClick={() => setOutput(format)}
                  type="button"
                >
                  {format === 'original' ? 'Original' : format.toUpperCase()}
                </button>
              ))}
            </fieldset>
            <label className="zip-option">
              <input checked={zip} onChange={(e) => setZip(e.target.checked)} type="checkbox" /> ZIP
            </label>
          </div>
          {images.length > 1 && (
            <div className="selection-tools">
              <small>
                {selected.filter((u) => images.some((m) => m.url === u)).length} selected
              </small>
              <button
                onClick={() => setSelected(images.slice(0, 100).map((m) => m.url))}
                type="button"
              >
                {images.length > 100 ? 'Select first 100' : 'Select all'}
              </button>
              <button onClick={() => setSelected([])} type="button">
                Clear
              </button>
            </div>
          )}
          {ready && (
            <div className="status" role="status">
              <strong>
                {ready.archive ? 'ZIP file size' : 'Total file size'} ·{' '}
                {bytesLabel(
                  ready.archive?.size ?? ready.files.reduce((sum, file) => sum + file.blob.size, 0)
                )}
              </strong>
              {ready.files.map((file) => (
                <div key={file.target}>
                  {file.name} · {bytesLabel(file.blob.size)}
                </div>
              ))}
            </div>
          )}
          <button
            className="primary"
            disabled={busy || !selected.length}
            onClick={() => (ready ? savePrepared() : saveImages())}
            type="button"
          >
            {ready ? 'Save to folder' : 'Check exact size'} (
            {ready?.files.length ?? selected.filter((u) => images.some((m) => m.url === u)).length})
          </button>
          {failed.length > 0 && (
            <button disabled={busy} onClick={() => saveImages(true)} type="button">
              Retry {failed.length} failed images
            </button>
          )}
        </section>
      ) : (
        <section>
          <details open={!info}>
            <summary>Source &amp; conversion</summary>
            <label>
              <input
                checked={mode === 'video' ? editorMp4 : forceMp3}
                onChange={(e) =>
                  mode === 'video' ? setEditorMp4(e.target.checked) : setForceMp3(e.target.checked)
                }
                type="checkbox"
              />{' '}
              {mode === 'video'
                ? 'Editing-compatible MP4 (H.264 video + AAC audio)'
                : 'Convert to MP3'}
            </label>
            <p className="hint">
              {mode === 'video'
                ? 'MP4 conversion uses 8-bit H.264, 30 fps and 48 kHz stereo AAC. It takes extra time and retains the original file. HDR and frame rate may change; no upscaling. Editor support still depends on its version.'
                : 'MP3 uses the bitrate below. Untick to keep the source audio. Higher bitrate does not restore missing source detail.'}
            </p>
            {mode === 'audio' && (
              <label>
                <input
                  checked={embedAudioCover}
                  onChange={(e) => setEmbedAudioCover(e.target.checked)}
                  type="checkbox"
                />{' '}
                Use video thumbnail as audio cover
              </label>
            )}
            <label>
              Page or detected media URL
              <input
                aria-label="Media URL"
                onChange={(e) => {
                  setUrl(e.target.value)
                  setInfo(undefined)
                }}
                value={url}
              />
            </label>
            <select
              aria-label="Detected media"
              onChange={(e) => {
                setUrl(e.target.value)
                setInfo(undefined)
              }}
              value=""
            >
              <option value="">
                Choose detected media ({media.filter((m) => m.kind !== 'image').length})
              </option>
              {media
                .filter((m) => m.kind !== 'image')
                .map((m, i) => (
                  <option key={m.url} value={m.url}>
                    {m.kind} {i + 1} · {new URL(m.url).hostname}
                  </option>
                ))}
            </select>
            <button
              className="primary"
              disabled={busy || !publicUrl(url)}
              onClick={analyze}
              type="button"
            >
              Analyze / Test connection
            </button>
          </details>
          {info && (
            <>
              <h2>{info.title}</h2>
              <div aria-live="polite" className="source-duration">
                <span aria-hidden="true">◷</span>
                <span>{mode === 'audio' ? 'Audio' : 'Video'} duration</span>
                <strong>{formatDuration(info.duration)}</strong>
              </div>
              {mode === 'video' && (
                <label>
                  Video quality
                  <select
                    aria-label="Video quality"
                    onChange={(e) => setVideo(e.target.value)}
                    value={videoId}
                  >
                    {info.formats
                      .filter((f) => f.vcodec && f.vcodec !== 'none')
                      .map((f) => (
                        <option key={f.format_id} value={f.format_id}>
                          {f.width && f.height
                            ? `${f.width} × ${f.height}`
                            : f.height
                              ? `${f.height}p`
                              : 'Source'}{' '}
                          · {f.ext} · {f.fps || '?'} fps · {f.vcodec} · {trackSize(measured(f))}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              <label>
                Audio language / dubbing
                <select
                  aria-label="Audio language"
                  onChange={(e) => setAudio(e.target.value)}
                  value={audioId}
                >
                  {!audioFormats(info).length && (
                    <option value={mode === 'video' ? 'none' : ''}>
                      No audio track in this source
                    </option>
                  )}
                  {audioFormats(info).map((f) => (
                    <option key={f.format_id} value={f.format_id}>
                      {language(f)} (Original) · {trackSize(f)}
                    </option>
                  ))}
                </select>
              </label>
              <p className="hint">
                Only tracks exposed by this source appear. If missing, change the website player’s
                language and Rescan. Your selected language is never silently replaced.
              </p>
              {mode === 'audio' && forceMp3 && (
                <label>
                  Audio bitrate
                  <select onChange={(e) => setBitrate(e.target.value)} value={bitrate}>
                    {[64, 96, 128, 160, 192, 256, 320].map((n) => (
                      <option key={n} value={n}>
                        {n ? `${n} kbps MP3` : 'Original source'}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                <input
                  checked={downloadSubs}
                  onChange={(e) => setDownloadSubs(e.target.checked)}
                  type="checkbox"
                />{' '}
                Include subtitles (uses desktop language settings; site limits may apply)
              </label>
              <label>
                <input checked={clip} onChange={(e) => setClip(e.target.checked)} type="checkbox" />{' '}
                Download selected part only
              </label>
              {clip && (
                <fieldset className="clip-editor">
                  <legend>Clip range</legend>
                  {duration > 0 && (
                    <div aria-hidden="true" className="clip-rail">
                      <i
                        style={{
                          left: `${Math.min(100, Math.max(0, (Number(start) / duration) * 100))}%`,
                          right: `${Math.min(100, Math.max(0, 100 - (Number(end) / duration) * 100))}%`
                        }}
                      />
                    </div>
                  )}
                  <div className="clip-grid">
                    <div>
                      <label>
                        Start (seconds)
                        <input
                          max={duration || undefined}
                          min="0"
                          onChange={(e) => setStart(e.target.value)}
                          step="any"
                          type="number"
                          value={start}
                        />
                      </label>
                      {duration > 0 && (
                        <input
                          aria-label="Start time slider"
                          max={duration}
                          min="0"
                          onChange={(e) =>
                            setStart(
                              String(
                                Math.max(
                                  0,
                                  Math.min(
                                    +e.target.value,
                                    Math.round((Number(end) - 0.1) * 1000) / 1000
                                  )
                                )
                              )
                            )
                          }
                          step="0.1"
                          type="range"
                          value={Number(start)}
                        />
                      )}
                    </div>
                    <div>
                      <label>
                        End (seconds)
                        <input
                          max={duration || undefined}
                          min="0"
                          onChange={(e) => setEnd(e.target.value)}
                          step="any"
                          type="number"
                          value={end}
                        />
                      </label>
                      {duration > 0 && (
                        <input
                          aria-label="End time slider"
                          max={duration}
                          min="0"
                          onChange={(e) =>
                            setEnd(
                              String(
                                Math.min(
                                  duration,
                                  Math.max(
                                    +e.target.value,
                                    Math.round((Number(start) + 0.1) * 1000) / 1000
                                  )
                                )
                              )
                            )
                          }
                          step="0.1"
                          type="range"
                          value={Number(end)}
                        />
                      )}
                    </div>
                  </div>
                  <small aria-live="polite">
                    {validClip
                      ? `Selected: ${Number((Number(end) - Number(start)).toFixed(3))} s`
                      : 'Enter an end time after the start and within the video duration.'}
                    {duration > 0 ? ` · Source: ${duration} s` : ''}
                  </small>
                  <div aria-live="polite" className="trim-size">
                    Trimmed file size:{' '}
                    {outputEstimate && validClip
                      ? `≈ ${bytesLabel(outputEstimate)}`
                      : 'Known after processing'}{' '}
                    <small>Estimate; no extra download needed.</small>
                  </div>
                </fieldset>
              )}
              <div aria-live="polite" className="status">
                <strong>
                  Source file size ·{' '}
                  {sourceKnown
                    ? (sourceExact ? '' : '≈ ') + bytesLabel(sourceBytes)
                    : 'Not supplied by this source'}
                </strong>
                {info.formats
                  .filter(
                    (f) => (mode === 'video' && f.format_id === videoId) || f.format_id === audioId
                  )
                  .map((f) => (
                    <div key={f.format_id}>
                      {f.ext.toUpperCase()} · {trackSize(f)}
                    </div>
                  ))}
                <div>
                  <strong>
                    {clip ? 'Trimmed output' : 'Download output'} ·{' '}
                    {outputEstimate
                      ? `≈ ${bytesLabel(outputEstimate)}`
                      : !(clip || editorMp4) && mode === 'video' && sourceKnown
                        ? `≈ ${bytesLabel(sourceBytes)}`
                        : mode === 'audio' && !forceMp3 && !clip && sourceKnown
                          ? bytesLabel(sourceBytes)
                          : 'Known after processing'}
                  </strong>
                </div>
                <small>
                  ≈ Estimated output. Merging, artwork, variable bitrate and conversion can change
                  the final size.
                </small>
                <button disabled={busy} onClick={() => setCheckEpoch((n) => n + 1)} type="button">
                  Recheck source availability / size
                </button>
              </div>
              <button
                className="primary"
                disabled={busy || !validClip || !audioId || (mode === 'video' && !videoId)}
                onClick={download}
                type="button"
              >
                Download with Beast
              </button>
            </>
          )}
        </section>
      )}
      <footer>Keep Beast Downloader open while saving.</footer>
    </main>
  )
}
function audioFormats(info: Info): Format[] {
  const all = info.formats.filter((f) => f.acodec && f.acodec !== 'none')
  const separate = all.filter((f) => !f.vcodec || f.vcodec === 'none')
  return (separate.length ? separate : all).sort(
    (a, b) => (a.language || '').localeCompare(b.language || '') || (b.tbr || 0) - (a.tbr || 0)
  )
}
