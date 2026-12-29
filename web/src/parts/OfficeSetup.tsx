import { useEffect, useState } from 'react'
import { act } from '../actions'
import { api } from '../api'
import { t } from '../i18n'
import { type Company, plugins, troubleOf } from '../office'
import { Button } from '../ui/button'
import { Modal, Status } from '../ui/kit'
import { Copy } from './Copy'

// Go fetches the program from the public repository, builds and runs it. Without a proxy in between,
// which can hold an older version for a while.
const program = 'GOPROXY=direct go run github.com/adityahimaone/orbit/cmd/orbit-office@main connect'
const command = (code: string) => `${program} ${location.origin} ${code}`

/** Connects a computer with one command, then shows how far it got. */
export function OfficeSetup({ company, onClose }: { company: Company; onClose: () => void }) {
  const [made, setMade] = useState<{ code: string; at: number } | null>(null)
  const [old, setOld] = useState(false)
  const known = company.seen_at > 0 || company.plugins.some((p) => p.state !== 'waiting')
  const paired = !!made && (company.paired_at ?? 0) >= made.at
  const make = () => act(async () => {
    const { code, expires_at } = await api<{ code: string; expires_at: number }>(`/api/m/office/companies/${company.id}/code`, 'POST', {})
    setOld(false)
    setMade({ code, at: expires_at - 600 })
  }, t('office.codeMade'))
  useEffect(() => {
    if (!made || paired) return
    const timer = setTimeout(() => setOld(true), 600_000)
    return () => clearTimeout(timer)
  }, [made, paired])
  return (
    <Modal title={t('office.setupTitle', { name: company.name })} onClose={onClose} note="">
      {known && !made && (
        <>
          <Copy label={t('office.setupUpdate')} text={program} />
          <p className="m">{t('office.setupUpdateNote')}</p>
        </>
      )}
      {!made && (
        <>
          {known && <h3>{t('office.setupOther')}</h3>}
          <p className="m">{t('office.setupLead')}</p>
          <div className="row"><Button type="button" className={known ? 'btn' : 'primary'} onClick={make}>{t('office.makeCode')}</Button></div>
        </>
      )}
      {made && !paired && (
        <>
          <Copy label={t('office.setupRun')} text={command(made.code)} />
          <ol className="m steps">{(['one', 'two', 'three'] as const).map((k) => <li key={k}>{t(`office.setupStep.${k}`)}</li>)}</ol>
          <div className="row" role="status">
            <Status s={old ? 'warn' : 'unknown'} label={t(old ? 'office.codeOld' : 'office.codeWaits')} />
            {old && <Button type="button" className="primary" onClick={make}>{t('office.makeCode')}</Button>}
          </div>
        </>
      )}
      {paired && (
        <div role="status">
          <p><Status s="ok" label={t('office.paired')} /></p>
          <ul className="list">
            {company.plugins.map((p) => {
              const trouble = troubleOf(p, company.seen_at, Date.now() / 1000)
              return <li key={p.kind}><div><p><strong>{plugins[p.kind].name}</strong></p><p className="m">{p.error ? t(`office.error.${p.error as 'auth_failed'}`) : t(trouble ? `office.trouble.${trouble}` : 'office.arrived', { name: plugins[p.kind].name })}</p></div></li>
            })}
          </ul>
        </div>
      )}
    </Modal>
  )
}
