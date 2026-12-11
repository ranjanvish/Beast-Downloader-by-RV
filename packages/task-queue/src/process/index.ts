// biome-ignore-all lint/performance/noBarrelFile: Stable public package entry point; consumers import this documented API.
export { killProcessTree } from './kill-process-tree'
export type { ReadPidStartTimeFn } from './pid-start-time'
export {
  isPidAlive,
  readPidStartTime,
  setReadPidStartTimeImpl
} from './pid-start-time'
export type { ProcessHandle, ProcessRegistryDeps } from './registry'
export { ProcessRegistry } from './registry'
export type { WatchdogConfig, WatchdogEntry } from './watchdog'
export { Watchdog } from './watchdog'
