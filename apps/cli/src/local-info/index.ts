// biome-ignore-all lint/performance/noBarrelFile: Stable public CLI entry point.
export type { UpgradeCheckInput, UpgradeCheckResult } from './upgrade'
export {
  checkUpgrade,
  compareSemver,
  defaultCachePath
} from './upgrade'
export type { CliVersionInfo } from './version'
export { readCliVersion } from './version'
