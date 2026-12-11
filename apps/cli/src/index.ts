// biome-ignore-all lint/performance/noBarrelFile: Stable public CLI entry point.
// Public exports for in-process consumers and host adapters.
// The CLI binary lives in ./bin.ts.

export { buildForwardedInput } from './download/build-input'
export type { EnqueueOptions, EnqueueResult } from './download/enqueue'
export { enqueueDownload } from './download/enqueue'
export type { ProbeOptions, ProbeResult, ProbeSpawner, ProbeSpawnHandle } from './download/probe'
export { runProbe } from './download/probe'
export * from './envelope'
export type {
  CliVersionInfo,
  UpgradeCheckInput,
  UpgradeCheckResult
} from './local-info'
export {
  checkUpgrade,
  compareSemver,
  defaultCachePath,
  readCliVersion
} from './local-info'
export * from './parser'
export { REDACTED_PLACEHOLDER, redactArgs, redactText } from './parser/redact'
export type { RunIO, RunResult } from './runtime'
export { run } from './runtime'
export * from './subcommands'
export * from './transport'
export type { AutomationClientOptions, HandshakeResponse } from './transport/automation-client'
export { AutomationClient, AutomationHttpError } from './transport/automation-client'
export type { AutostartOptions, AutostartResult } from './transport/autostart'
export { ensureDesktopReady } from './transport/autostart'
export type { ConnectOptions, ConnectResult } from './transport/connect'
export { connect } from './transport/connect'
export type { DescriptorPayload, ReadDescriptorResult } from './transport/descriptor'
export { isPidAlive, readDescriptor, resolveDescriptorPath } from './transport/descriptor'
export type { LocalClientHandle, LocalClientOptions } from './transport/local-client'
export { createLocalClient } from './transport/local-client'
