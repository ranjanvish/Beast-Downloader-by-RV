// biome-ignore-all lint/performance/noBarrelFile: Stable public package entry point; consumers import this documented API.
// Public surface of @vidbee/subscriptions-core. Adapters import from here.

export type { EnqueueItem, EnqueueItemContext, SubscriptionsApiOptions } from './api'
export { SubscriptionsApi } from './api'
export type { AutoDownloadInputs } from './auto-download'
export { decideAutoDownloads } from './auto-download'
export type { SubscriptionContract } from './contract'
export { subscriptionContract } from './contract'
export type { NormalizeOptions } from './feed-items'
export {
  dedupeFeedItems,
  normalizeFeedItems,
  resolveFeedCover,
  resolveThumbnail
} from './feed-items'
export type { FeedFetcher } from './feed-parser'
export { RssParserFeedFetcher } from './feed-parser'
export { buildFeedKey, resolveFeedFromInput } from './feed-resolver'
export {
  buildDefaultSubscriptionDirectory,
  sanitizeCommaList,
  sanitizeTemplateInput
} from './form'
export type { LeaderElectionOptions, MetaStore } from './leader'
export { LeaderElection } from './leader'
export type { FeedCheckSchedulerOptions } from './scheduler'
export { FeedCheckScheduler } from './scheduler'
export * from './schemas'
export type { SubscriptionItemQueueStatus, SubscriptionStatusMeta } from './status'
export {
  disabledStatusMeta,
  getSubscriptionStatusMeta,
  resolveSubscriptionItemStatus
} from './status'
export type { CreateSqliteStoresOptions, QueueLinkSelector, SubscriptionsStore } from './store'
export {
  createSqliteMetaStore,
  createSqliteSubscriptionsStore,
  InMemoryMetaStore
} from './store'
export * from './types'
