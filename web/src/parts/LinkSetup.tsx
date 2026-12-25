// How to let Orbit edit link.json. Only a command on the computer itself can allow it.
import { useState } from 'react'
import { t } from '../i18n'
import { useLive } from '../live'
import type { KanbanComputers } from '../types'
import { Card, Load, Segmented } from '../ui/kit'
import { Copy } from './Copy'

/** The computer decides how far this goes, so the choice is part of what is run there. */
const command = (code: string, direct: boolean) => `orbit-link manage ${code}${direct ? ' --direct' : ''}`

export default function LinkSetup({ computer }: { computer: KanbanComputers['machines'][number] }) {
  const q = useLive<{ code: string; passkeys: string[] }>('/api/m/tools/manage-code')
  const [mode, setMode] = useState<'direct' | 'confirm'>('confirm')
  // Version 3 is the first that can do this.
  if (!(Number(computer.version) >= 3)) return <Card title={t('link.off.title')}><p className="pad">{t('link.off.old')}</p></Card>
  return (
    <Card title={t('link.off.title')} note={t('link.off.text', { name: computer.name })}>
      <Load q={q}>
        {({ code, passkeys }) => (
          <div className="pad linksetup">
            <Segmented label={t('link.off.how')} value={mode} options={[['confirm', t('link.off.confirm')], ['direct', t('link.off.direct')]]} onChange={setMode} />
            <p>{t(mode === 'direct' ? 'link.off.directNote' : 'link.off.confirmNote')}</p>
            <Copy label={t('link.off.command')} text={command(code, mode === 'direct')} />
            <p className="m">{[t('link.off.server'), t('link.off.passkeys', { list: passkeys.join(', ') }), t('link.off.stop')].join(' ')}</p>
          </div>
        )}
      </Load>
    </Card>
  )
}
