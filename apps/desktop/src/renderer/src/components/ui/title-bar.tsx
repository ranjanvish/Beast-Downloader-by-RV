import { TitleBar as SharedTitleBar } from '@vidbee/ui/components/ui/title-bar'
import { useSetAtom } from 'jotai'
import { Moon, Sun } from 'lucide-react'
import { useTheme } from 'next-themes'
import { type ReactNode, useEffect, useState } from 'react'
import { toast } from 'sonner'
import IconFluentDismiss20Regular from '~icons/fluent/dismiss-20-regular'
import IconFluentMaximize20Regular from '~icons/fluent/maximize-20-regular'
import IconFluentSquareMultiple20Regular from '~icons/fluent/square-multiple-20-regular'
import IconFluentSubtract20Regular from '~icons/fluent/subtract-20-regular'
import { ipcEvents, ipcServices } from '../../lib/ipc'
import { saveSettingAtom } from '../../store/settings'
import '../../assets/title-bar.css'

interface TitleBarProps {
  className?: string
  platform?: string
  children?: ReactNode
}

export function TitleBar({ children, className, platform }: TitleBarProps) {
  const [isMaximized, setIsMaximized] = useState(false)

  const { resolvedTheme } = useTheme()
  const saveSetting = useSetAtom(saveSettingAtom)
  const [saving, setSaving] = useState(false)
  const night = resolvedTheme === 'dark'
  async function toggleTheme() {
    setSaving(true)
    try {
      await saveSetting({ key: 'theme', value: night ? 'light' : 'dark' })
    } catch {
      toast.error('Could not save the theme')
    } finally {
      setSaving(false)
    }
  }

  useEffect(() => {
    const handleMaximized = () => {
      setIsMaximized(true)
    }

    const handleUnmaximized = () => {
      setIsMaximized(false)
    }

    ipcEvents.on('window-maximized', handleMaximized)
    ipcEvents.on('window-unmaximized', handleUnmaximized)

    return () => {
      ipcEvents.removeListener('window-maximized', handleMaximized)
      ipcEvents.removeListener('window-unmaximized', handleUnmaximized)
    }
  }, [])

  return (
    <SharedTitleBar
      className={className}
      icons={{
        close: IconFluentDismiss20Regular,
        maximize: IconFluentMaximize20Regular,
        minimize: IconFluentSubtract20Regular,
        restore: IconFluentSquareMultiple20Regular
      }}
      isMaximized={isMaximized}
      onClose={() => ipcServices.window.close()}
      onMaximize={() => ipcServices.window.maximize()}
      onMinimize={() => ipcServices.window.minimize()}
      platform={platform}
    >
      {children}
      <button
        aria-checked={night}
        aria-label="Night mode"
        className="rv-sky-switch"
        disabled={saving}
        onClick={toggleTheme}
        role="switch"
        title={night ? 'Switch to day mode' : 'Switch to night mode'}
        type="button"
      >
        <span aria-hidden="true" className="rv-sky-orb">
          <Sun className="rv-sky-sun" size={15} />
          <Moon className="rv-sky-moon" size={14} />
        </span>
      </button>
    </SharedTitleBar>
  )
}
