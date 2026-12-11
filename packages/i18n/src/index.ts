// biome-ignore-all lint/performance/noBarrelFile: Stable public package entry point; consumers import this documented API.
export { createI18nOptions, initSharedI18n } from './init'
export type { LanguageCode, LanguageDefinition } from './languages'
export {
  defaultLanguageCode,
  languageList,
  languages,
  normalizeLanguageCode,
  supportedLanguageCodes
} from './languages'
export type { TranslationDictionary } from './resources'
export { translationResources } from './resources'
