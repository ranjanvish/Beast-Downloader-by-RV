import { type IpcContext, IpcMethod, IpcService } from 'electron-ipc-decorator'
import type { ImageOutput } from '../../../shared/image-download'
import {
  consumeImportedImages,
  previewImage,
  saveImages,
  scanImages
} from '../../lib/image-downloads'
import { cachedMediaSize } from '../../lib/media-size-cache'

export class ImageService extends IpcService {
  static readonly groupName = 'images'

  @IpcMethod()
  async metadata(_context: IpcContext, url: string) {
    return cachedMediaSize(url)
  }

  @IpcMethod()
  scan(_context: IpcContext, url: string) {
    return scanImages(url)
  }

  @IpcMethod()
  preview(_context: IpcContext, url: string) {
    return previewImage(url)
  }

  @IpcMethod()
  consumeImported(_context: IpcContext) {
    return consumeImportedImages()
  }

  @IpcMethod()
  save(
    _context: IpcContext,
    options: {
      images: { url: string; title?: string }[]
      pageUrl?: string
      output: ImageOutput
      directory?: string
    }
  ) {
    return saveImages(options)
  }
}
