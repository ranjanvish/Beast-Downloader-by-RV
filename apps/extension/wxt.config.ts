import { defineConfig } from 'wxt'
import identity from './beast-identity.json'
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    default_locale: 'en',
    name: 'Beast Browser Companion',
    description: 'Choose videos, audio languages and images for Beast Downloader.',
    action: { default_title: 'Beast Browser Companion' },
    version: '3.1.2',
    key: identity.key,
    incognito: 'not_allowed',
    host_permissions: ['http://127.0.0.1/*'],
    content_scripts: [
      {
        matches: ['https://*/*', 'http://*/*'],
        js: ['media-overlay.js'],
        all_frames: true,
        run_at: 'document_idle'
      }
    ],
    optional_host_permissions: ['https://*/*', 'http://*/*'],
    browser_specific_settings: {
      gecko: { id: 'beast-companion@ranjanvish', strict_min_version: '121.0' }
    },
    permissions: [
      'nativeMessaging',
      'activeTab',
      'storage',
      'scripting',
      'contextMenus',
      'downloads',
      'webRequest',
      'alarms'
    ],
    content_security_policy: {
      extension_pages: "script-src 'self'; object-src 'none'; base-uri 'none'"
    },
    commands: {
      'open-beast': {
        suggested_key: { default: 'Alt+Shift+B' },
        description: 'Open Beast media and images'
      }
    }
  }
})
