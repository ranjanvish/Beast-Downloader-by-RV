'use strict'
const path = require('node:path')
const root = path.resolve(__dirname, '../../..')
// Exercise edited workspace components rather than stale copied dependencies.
module.exports = Object.fromEntries(
  [
    'db',
    'i18n',
    'logger',
    'downloader-core',
    'task-queue',
    'subscriptions-core',
    'transcription',
    'ui'
  ].map((name) => [`@vidbee/${name}`, path.join(root, 'packages', name, 'src')])
)
