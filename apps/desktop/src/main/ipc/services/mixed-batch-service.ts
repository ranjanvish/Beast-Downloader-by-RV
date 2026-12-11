import { type IpcContext, IpcMethod, IpcService } from 'electron-ipc-decorator'
import type { MixedBatchAction } from '../../../shared/mixed-download'
import { downloadLibrary } from '../../lib/download-library'
import {
  executeMixedBatch,
  mixedBatchSnapshot,
  mixedBatchToken,
  mixedFormatSizes
} from '../../lib/mixed-batch-host'
import { mixedPreview } from '../../lib/mixed-preview'

export class MixedBatchService extends IpcService {
  static readonly groupName = 'batch'
  @IpcMethod()
  formatSizes(_context: IpcContext, id: string, ids: string[]) {
    return mixedFormatSizes(id, ids)
  }
  @IpcMethod()
  library(_context: IpcContext, page = 0, kind = 'all', query = '') {
    return downloadLibrary(page, kind, query)
  }
  @IpcMethod()
  preview(_context: IpcContext, id: string, refresh = false, source = false) {
    return mixedPreview(id, refresh, source)
  }
  @IpcMethod()
  snapshot(_context: IpcContext, page = 0, query = '', status = 'all') {
    return mixedBatchSnapshot(page, query, status)
  }
  @IpcMethod()
  changes(_context: IpcContext, page: number, query: string, status: string, previous: string) {
    const token = mixedBatchToken()
    return token === previous ? null : { token, snapshot: mixedBatchSnapshot(page, query, status) }
  }
  @IpcMethod()
  execute(_context: IpcContext, action: MixedBatchAction, body: Record<string, unknown> = {}) {
    return executeMixedBatch(action, body)
  }
}
