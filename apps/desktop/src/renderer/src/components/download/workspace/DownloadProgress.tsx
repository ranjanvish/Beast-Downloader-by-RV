import type { MixedEntry } from '@shared/mixed-download'
import { useTranslation } from 'react-i18next'
import './download-progress.css'

export function DownloadProgress({ entry }: { entry: MixedEntry }) {
  const { t } = useTranslation()
  const { status, progress, processing } = entry
  if (!['queued', 'downloading', 'paused', 'completed'].includes(status)) {
    return null
  }

  const label =
    status === 'completed'
      ? t('download.completed')
      : status === 'paused'
        ? t('download.paused')
        : status === 'queued'
          ? t('download.downloadPending')
          : processing
            ? t('download.processing')
            : t('download.downloading')
  const percent =
    status === 'completed'
      ? 100
      : Number.isFinite(progress) && progress > 0 && (!processing || progress < 100)
        ? Math.min(100, Math.floor(progress * 10) / 10)
        : undefined
  const moving = (status === 'downloading' || status === 'queued') && percent === undefined
  return (
    <div className="beast-download-meter" data-moving={moving}>
      <div className="beast-download-meter-label">
        <span>{label}</span>
        {percent !== undefined && <strong>{percent}%</strong>}
      </div>
      <div
        aria-label={t('download.progress')}
        aria-valuemax={100}
        aria-valuemin={0}
        aria-valuenow={percent}
        aria-valuetext={percent === undefined ? label : undefined}
        className="beast-download-meter-track"
        role="progressbar"
      >
        <span style={{ width: percent === undefined ? (moving ? '28%' : '0%') : `${percent}%` }} />
      </div>
    </div>
  )
}
