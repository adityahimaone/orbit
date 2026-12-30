// Edits the link.json of one computer. The computer sends the file and has the last word: it
// checks the text, says what it would change, and only takes it with a passkey signature.
import { lazy, Suspense, useState } from 'react'
import { act, toast } from '../actions'
import { api, ApiError, type Proof } from '../api'
import { locale, t, tx } from '../i18n'
import { challengeText, type LinkFile, type LinkOpened, type LinkPlan, parse, shaped, tidy, write } from '../linkConfig'
import { reload } from '../live'
import type { KanbanComputers } from '../types'
import { Button } from '../ui/button'
import { TextArea } from '../ui/form'
import { Card, Modal, Segmented, Status } from '../ui/kit'
import FindFolders from './FindFolders'
import { LinkForms } from './LinkForms'
import LinkSetup from './LinkSetup'

import { useLocked } from '../locks'

const StepUp = lazy(() => import('./StepUp'))

type Computer = KanbanComputers['machines'][number]
type Review = Extract<LinkPlan, { nonce: string }> & { text: string }

const bytes = (s: string) => new TextEncoder().encode(s)
const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(s)))
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
const base64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/** The challenge is made here from the text on screen, not taken from the server. */
async function sign(file: LinkOpened, nonce: string, text: string) {
  const challenge = base64url(await digest(challengeText(file.public_key, nonce, file.hash, hex(await digest(text)))))
  const cred = (await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON({
    challenge, rpId: location.hostname, userVerification: 'required', allowCredentials: file.keys.map((id) => ({ id, type: 'public-key' })),
  }) })) as PublicKeyCredential
  return cred.toJSON()
}

/** 20261225T054438.123Z, which is how the computer names an older version. */
const when = (name: string) => new Date(name.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)/, '$1-$2-$3T$4:$5:$6')).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })

export default function LinkEditor({ computer }: { computer: Computer }) {
  const [file, setFile] = useState<LinkOpened | null>(null)
  const [draft, setDraft] = useState('')
  const [view, setView] = useState<'forms' | 'json'>('forms')
  const [asking, setAsking] = useState(false)
  const [review, setReview] = useState<Review | null>(null)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const base = `/api/m/tools/machines/${computer.id}/config`

  const parsed = parse(draft)
  const forms = !!parsed && shaped(parsed)
  const dirty = !!file && draft !== file.text
  const shown = forms ? view : 'json'

  const locked = useLocked('link.config')
  const open = async (proof?: Proof) => {
    setAsking(false)
    let next: LinkOpened | null = null
    if (!(await act(async () => { next = await api<LinkOpened>(`${base}/open`, 'POST', { proof }) }, t('link.opened'))) || !next) return
    // What was typed stays, also when the file is newer now. The review compares it with that one.
    if (!dirty) setDraft((next as LinkOpened).text)
    setFile(next)
    setProblem('')
  }

  const ask = () => { if (locked) setAsking(true); else void open() }

  /** What to do about an answer that means "start over": the text stays, the file is read again. */
  const failed = (e: unknown) => {
    setReview(null)
    const code = e instanceof ApiError ? e.code : ''
    if (code === 'config_expired' || code === 'config_changed') {
      setProblem(t(code === 'config_changed' ? 'link.changedThere' : 'link.again'))
      ask()
    } else if (e instanceof Error && e.name === 'NotAllowedError') toast.info(t('gate.cancelled'))
    else setProblem((e as Error).message)
  }

  const check = async () => {
    if (!file) return
    const text = shown === 'forms' ? write(tidy(parsed!)) : draft
    setBusy(true)
    setProblem('')
    try {
      const plan = await api<LinkPlan>(`${base}/plan`, 'POST', { visit: file.visit, base: file.hash, text })
      if (plan.problem !== undefined) setProblem(plan.problem)
      else setReview({ ...plan, text })
    } catch (e) { failed(e) }
    setBusy(false)
  }

  const save = async () => {
    if (!file || !review) return
    setBusy(true)
    try {
      const proof = await sign(file, review.nonce, review.text)
      const res = await api<{ state: string; hash?: string }>(`${base}/save`, 'POST', { visit: file.visit, nonce: review.nonce, base: file.hash, text: review.text, proof })
      const saved = res.state === 'saved'
      toast.success(t(saved ? 'link.saved' : 'link.sent'))
      setDraft(saved ? review.text : file.text)
      setFile(saved ? { ...file, text: review.text, hash: res.hash!, missing: review.missing, waiting: false } : { ...file, waiting: true })
      setReview(null)
      void reload()
    } catch (e) { failed(e) }
    setBusy(false)
  }

  const load = async (name: string) => {
    try {
      setDraft((await api<{ text: string }>(`${base}/old`, 'POST', { visit: file!.visit, name })).text)
      toast.success(t('link.loaded'))
    } catch (e) { failed(e) }
  }

  if (!computer.manage) return <LinkSetup computer={computer} />
  return (
    <>
      {!file && (
        <Card title={t('link.open')} note={t('link.openNote')} actions={<Status s={computer.online ? 'ok' : 'unknown'} label={t(computer.online ? 'kanban.machines.online' : 'kanban.machines.offline')} />}>
          <div className="pad">
            {computer.online ? <Button type="button" className="primary" onClick={ask}>{t('link.open')}</Button> : <p>{t('link.off.offline')}</p>}
          </div>
        </Card>
      )}
      {file && (
        <div className="linkedit">
          <div className="linkbar">
            <Segmented label={t('link.view')} value={shown} options={[['forms', t('link.forms')], ['json', t('link.json')]]} onChange={(v) => { if (v === 'json' || forms) setView(v) }} />
            <Status s={dirty ? 'warn' : 'ok'} label={t(dirty ? 'link.dirty' : 'link.clean')} />
            <div className="row">
              <Button type="button" className="btn" disabled={!dirty || busy} onClick={() => { setDraft(file.text); setProblem('') }}>{t('link.discard')}</Button>
              <Button type="button" className="primary" disabled={!dirty || busy || !file.writable} onClick={check}>{t('link.review')}</Button>
            </div>
            {problem && <p className="linkproblem" role="alert">{problem}</p>}
          </div>
          <p className="m">{t(file.direct ? 'link.mode.direct' : 'link.mode.confirm')}</p>
          {!file.writable && <p className="note" role="alert">{t('link.readonly')}</p>}
          {!file.keys.length && <p className="note" role="alert">{t('link.keyless')}</p>}
          {file.waiting && <p className="note">{t('link.waiting')}</p>}
          {!!file.missing?.length && <p className="note">{t('link.missing', { names: file.missing.join(', ') })}</p>}
          {shown === 'forms' && file.find && <FindFolders file={parsed!} base={base} visit={file.visit} onAdd={(f) => setDraft(write(f))} onFail={failed} />}
          {shown === 'forms' ? <LinkForms file={parsed!} onChange={(f: LinkFile) => setDraft(write(f))} /> : (
            <Card title={t('link.json')} note={forms ? undefined : t('link.noForms')}>
              <div className="pad"><TextArea label={t('link.text')} placeholder={t('link.textHint')} value={draft} onChange={setDraft} rows={24} /></div>
            </Card>
          )}
          {!!file.old.length && (
            <Card title={t('link.older')} note={t('link.olderNote')}>
              <ul className="list">
                {file.old.map((name) => <li key={name}><div>{when(name)}</div><Button type="button" className="btn small" aria-label={`${t('link.load')}: ${when(name)}`} onClick={() => load(name)}>{t('link.load')}</Button></li>)}
              </ul>
            </Card>
          )}
        </div>
      )}
      {asking && <Suspense fallback={null}><StepUp title={t('link.open')} text={problem || t('link.openNote')} onProof={open} onClose={() => setAsking(false)} /></Suspense>}
      {review && (
        <Modal title={t('link.confirmTitle', { name: computer.name })} onClose={() => { if (!busy) setReview(null) }} className="wideform">
          <p className="m">{t('link.checked')}</p>
          {review.changes.length ? (
            <ul className="list linkchanges">
              {review.changes.map((c) => (
                <li key={`${c.part}/${c.name}/${c.kind}`}>
                  <div>
                    <p><strong>{c.name || tx(`link.part.${c.part}`, c.part)}</strong></p>
                    <p className="m">{[c.name && tx(`link.part.${c.part}`, c.part), tx(`link.kindOf.${c.kind}`, c.kind), c.fields?.join(', ')].filter(Boolean).join(' · ')}</p>
                  </div>
                  <Status s={c.opens ? 'warn' : 'ok'} label={t(c.opens ? 'link.opens' : 'link.less')} />
                </li>
              ))}
            </ul>
          ) : <p>{t('link.none')}</p>}
          {!!review.missing.length && <p className="note">{t('link.missing', { names: review.missing.join(', ') })}</p>}
          {review.waits && <p className="note">{t('link.waits')}</p>}
          <p className="m">{t('link.pin')}</p>
          <div className="row end">
            <Button type="button" className="btn" disabled={busy} onClick={() => setReview(null)}>{t('common.cancel')}</Button>
            <Button type="button" className="primary" disabled={busy} onClick={save}>{t('link.sign')}</Button>
          </div>
        </Modal>
      )}
    </>
  )
}
