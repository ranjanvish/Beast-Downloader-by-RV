import { lookup } from 'node:dns/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isExtensionSourceUrl } from '../../shared/extension-source-url'

/** Probe a byte, pin public DNS, validate redirects, and never download the whole media. */
export async function probeMedia(
  value: string,
  head = false
): Promise<{ available: boolean; bytes?: number }> {
  const signal = AbortSignal.timeout(10_000)
  let current = value
  for (let redirects = 0; redirects <= 4; redirects++) {
    if (!isExtensionSourceUrl(current)) {
      throw new Error('Unsupported media address.')
    }
    const url = new URL(current)
    const addresses = await lookup(url.hostname, { all: true })
    if (
      !addresses.length ||
      addresses.some(({ address, family }) => {
        if (family === 6) {
          return !/^[23][0-9a-f]{3}:/i.test(address)
        }
        const [a, b, c] = address.split('.').map(Number)
        return (
          a === 0 ||
          a === 10 ||
          a === 127 ||
          a >= 224 ||
          (a === 169 && b === 254) ||
          (a === 172 && b >= 16 && b <= 31) ||
          (a === 192 && (b === 168 || b === 0)) ||
          (a === 100 && b >= 64 && b <= 127) ||
          (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
          (a === 203 && b === 0 && c === 113)
        )
      })
    ) {
      throw new Error('Private and local network image addresses are not supported.')
    }
    const address = addresses.find((record) => record.family === 4) || addresses[0]

    const result = await new Promise<{
      location?: string
      available: boolean
      bytes?: number
      retryHead?: boolean
    }>((resolve, reject) => {
      const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(
        url,
        {
          signal,
          method: head ? 'HEAD' : 'GET',
          family: address.family,
          lookup: (_host, _options, callback) => callback(null, address.address, address.family),
          headers: {
            ...(head ? {} : { Range: 'bytes=0-0' }),
            'Accept-Encoding': 'identity',
            'User-Agent': 'Mozilla/5.0 BeastDownloader'
          }
        },
        (res) => {
          const status = res.statusCode || 0
          if (status >= 300 && status < 400 && res.headers.location) {
            resolve({ location: res.headers.location, available: false })
            res.destroy()
            return
          }
          if (!head && [400, 405, 416].includes(status)) {
            res.destroy()
            resolve({ available: false, location: undefined, retryHead: true })
            return
          }
          const mime = String(res.headers['content-type'] || '').toLowerCase()
          const valid =
            (status === 200 || status === 206) &&
            /^(image\/|audio\/|video\/|application\/(octet-stream|mp4))/.test(mime)
          if (!valid) {
            resolve({ available: false })
            res.destroy()
            return
          }
          const total =
            status === 206
              ? Number(String(res.headers['content-range'] || '').match(/\/(\d+)$/)?.[1])
              : Number(res.headers['content-length'])
          const bytes =
            !res.headers['content-encoding'] && Number.isSafeInteger(total) && total > 0
              ? total
              : undefined
          resolve({ available: true, bytes })
          res.destroy()
        }
      )
      req.once('error', reject)
      req.end()
    })
    if (result.retryHead) {
      return probeMedia(current, true)
    }
    if (result.location) {
      current = new URL(result.location, current).href
      continue
    }
    return result
  }
  throw new Error('Too many media redirects.')
}
