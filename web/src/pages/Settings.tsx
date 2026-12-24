import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import { useState, type FormEvent } from 'react'
import { act, send, theme } from '../actions'
import { api, register } from '../api'
import type { PageProps } from '../App'
import { age, dateTime, moduleName } from '../format'
import { useLive } from '../live'
import { lock } from '../Shell'
import type { Agent, Integration, Module, Passkey, Session, Source } from '../types'
import { SecretField, TextField } from '../ui/form'
import { Icon } from '../ui/icons'
import { Card, Confirm, Load, Modal, Segmented, Status } from '../ui/kit'
import { Button } from '../ui/button'

type Tab = 'keamanan' | 'modul' | 'sumber' | 'tampilan'
const tabs = [['keamanan', 'Keamanan'], ['modul', 'Modul'], ['sumber', 'Sumber'], ['tampilan', 'Tampilan']] as const

const about: Record<string, string> = {
  devices: 'Membaca status tailnet. Satu-satunya tulisan: lokasi di peta, di database Orbit.',
  cloudflare: 'Membaca zona, DNS, Workers, R2, dan mengecek situs.',
  github: 'Membaca PR, CI, dan temuan Dependabot.',
  renewal: 'Tanggal yang kamu isi sendiri.',
}

/** "Chrome di macOS" from a user agent string. */
function browser(ua: string) {
  const app = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  return os ? `${app} di ${os}` : app
}

function Security({ hasPin, reloadAuth }: PageProps) {
  const keys = useLive<Passkey[]>('/api/account/passkeys')
  const sessions = useLive<Session[]>('/api/account/sessions')
  const [pin, setPin] = useState('')
  const [rename, setRename] = useState<Passkey | null>(null)
  const [label, setLabel] = useState('')
  const [remove, setRemove] = useState<Passkey | null>(null)
  const [revoke, setRevoke] = useState<Session | null>(null)

  const savePin = async (e: FormEvent) => {
    e.preventDefault()
    if (await send('/api/auth/pin', 'POST', { pin }, 'PIN disimpan.')) { setPin(''); reloadAuth() }
  }
  const saveName = async (e: FormEvent) => {
    e.preventDefault()
    if (await send(`/api/account/passkeys/${rename!.id}`, 'PATCH', { label })) setRename(null)
  }

  return (
    <div className="cols">
      <Card title="Passkey terdaftar" note="Daftarkan minimal dua supaya tidak terkunci di luar."
        actions={<Button type="button" className="primary" onClick={() => act(() => register(''), 'Passkey ditambahkan.')}><Icon name="plus" size={16} />Tambah</Button>}>
        <Load q={keys}>
          {(list) => (
            <ul className="list">
              {list.map((k) => (
                <li key={k.id}>
                  <div>
                    <strong className="status"><Icon name="key" size={16} />{k.label}</strong>
                    <p className="m">Dibuat {dateTime(k.created_at)} · {k.used_at ? `dipakai ${dateTime(k.used_at)}` : 'belum dipakai login'}</p>
                  </div>
                  <div className="row">
                    <Button type="button" className="btn small" onClick={() => { setRename(k); setLabel(k.label) }}>Ubah nama</Button>
                    <Button type="button" className="btn small" disabled={list.length < 2} title={list.length < 2 ? 'Passkey terakhir tidak bisa dihapus' : undefined} onClick={() => setRemove(k)}>Hapus</Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Load>
      </Card>

      <Card title="Sesi aktif" note="Sesi berakhir sendiri setelah 12 jam.">
        <Load q={sessions}>
          {(list) => (
            <ul className="list">
              {list.map((s) => (
                <li key={s.id}>
                  <div>
                    <strong>{browser(s.agent)}{s.current && <span className="chip">sesi ini</span>}</strong>
                    <p className="m">Masuk {dateTime(s.created_at)}{s.last_seen_at ? ` · aktif ${age(s.last_seen_at, Date.now())}` : ' · terkunci'}</p>
                  </div>
                  {!s.current && <Button type="button" className="btn small" onClick={() => setRevoke(s)}>Putuskan</Button>}
                </li>
              ))}
            </ul>
          )}
        </Load>
      </Card>

      <Card title={hasPin ? 'Ganti PIN' : 'Buat PIN'} note="Membuka layar yang terkunci setelah diam 15 menit. PIN tidak bisa dipakai untuk login.">
        <form className="pad" onSubmit={savePin}>
          <SecretField label="PIN baru, minimal 6 karakter" value={pin} onChange={setPin} fresh />
          <div className="row end">
            {hasPin && <Button type="button" className="btn" onClick={() => lock(true, reloadAuth)}><Icon name="lock" size={16} />Kunci sekarang</Button>}
            <Button type="submit" className="primary" disabled={pin.length < 6}>Simpan PIN</Button>
          </div>
        </form>
      </Card>

      <Card title="Sesi ini">
        <div className="pad">
          <p className="m">Menambah atau menghapus passkey meminta passkey lagi kalau login sudah lebih dari 5 menit.</p>
          <div className="row end"><Button type="button" className="btn" onClick={() => api('/api/auth/logout', 'POST').finally(reloadAuth)}><Icon name="out" size={16} />Keluar</Button></div>
        </div>
      </Card>

      {rename && (
        <Modal title="Ubah nama passkey" onClose={() => setRename(null)}>
          <form onSubmit={saveName}>
            <TextField label="Nama" autoFocus maxLength={64} value={label} onChange={setLabel} />
            <div className="row end"><Button type="button" className="btn" onClick={() => setRename(null)}>Batal</Button><Button type="submit" className="primary" disabled={!label.trim()}>Simpan</Button></div>
          </form>
        </Modal>
      )}
      {remove && <Confirm title={`Hapus passkey ${remove.label}?`} text="Perangkat itu tidak bisa login lagi, dan semua sesi lain ikut diputus." action="Hapus passkey" onClose={() => setRemove(null)} onYes={() => send(`/api/account/passkeys/${remove.id}`, 'DELETE', undefined, 'Passkey dihapus.')} />}
      {revoke && <Confirm title="Putuskan sesi ini?" text={`${browser(revoke.agent)} harus login lagi dengan passkey.`} action="Putuskan" onClose={() => setRevoke(null)} onYes={() => send(`/api/account/sessions/${revoke.id}`, 'DELETE', undefined, 'Sesi diputus.')} />}
    </div>
  )
}

function Modules() {
  const q = useLive<Module[]>('/api/modules')
  return (
    <Card title="Modul" note="Saklar mati: tidak dipoll, tidak bisa dibaca, dan hilang dari daftar perhatian.">
      <Load q={q}>
        {(mods) => (
          <ul className="list">
            {mods.map((m) => (
              <li key={m.id}>
                <div><strong>{moduleName[m.id] ?? m.id}</strong><p className="m">{about[m.id]}</p></div>
                <Switch className="toggle" aria-label={`Modul ${moduleName[m.id] ?? m.id}`} checked={m.enabled} onCheckedChange={(on) => { send(`/api/modules/${m.id}`, 'PUT', { enabled: on }, 'Modul diperbarui.') }}><SwitchThumb /></Switch>
              </li>
            ))}
          </ul>
        )}
      </Load>
    </Card>
  )
}

function SourceList() {
  const sources = useLive<Source[]>('/api/sources')
  const setup = useLive<Integration[]>('/api/integrations')
  const now = Date.now()
  return (
    <div className="cols">
      <Card title="Sumber data" note="Kapan terakhir berhasil, dan kenapa gagal.">
        <Load q={sources}>
          {(list) => (
            <ul className="list">
              {list.map((s) => (
                <li key={s.source}>
                  <div>
                    <Status s={!s.enabled ? 'off' : s.state === 'live' ? (s.error ? 'warn' : 'ok') : 'unknown'} label={s.source} />
                    <p className="m">{!s.enabled ? 'modul dimatikan' : `${age(s.ok_at, now)}${s.state === 'stale' ? ' (STALE)' : ''} · tiap ${Math.round(s.interval_seconds / 60)} mnt`}</p>
                    {s.error && <p className="err">{s.error}</p>}
                  </div>
                  {s.push
                    ? <span className="chip">dikirim agent</span>
                    : <Button type="button" className="btn small" disabled={!s.enabled} onClick={() => send(`/api/sources/${s.source}/refresh`, 'POST', undefined, `${s.source} diambil ulang.`)}><Icon name="sync" size={15} />Ambil ulang</Button>}
                </li>
              ))}
            </ul>
          )}
        </Load>
      </Card>
      <Card title="Integrasi" note="Token disimpan sebagai secret Worker, tidak pernah dikirim ke browser.">
        <Load q={setup}>
          {(list) => (
            <ul className="list">
              {list.map((i) => (
                <li key={i.id}>
                  <div>
                    <Status s={i.configured ? 'ok' : 'off'} label={`${i.name}: ${i.configured ? 'sudah diatur' : 'belum diatur'}`} />
                    <p className="m"><code>{i.env}</code></p>
                    <p className="m">Izin: {i.scope}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Load>
      </Card>
      <Agents />
    </div>
  )
}

function Agents() {
  const q = useLive<Agent[]>('/api/account/agents')
  const [revoke, setRevoke] = useState<Agent | null>(null)
  const now = Date.now()
  return (
    <Card title="Token agent" note="Dipakai agent di VPS untuk mengirim data perangkat. Token baru hanya dibuat lewat CLI admin.">
      <Load q={q}>
        {(list) => (
          <ul className="list">
            {!list.length && <li><p className="m">Belum ada token aktif.</p></li>}
            {list.map((a) => (
              <li key={a.id}>
                <div><strong>{a.label}</strong><p className="m">Dibuat {dateTime(a.created_at)} · {a.used_at ? `kirim terakhir ${age(a.used_at, now)}` : 'belum pernah dipakai'}</p></div>
                <Button type="button" className="btn small" onClick={() => setRevoke(a)}>Cabut</Button>
              </li>
            ))}
          </ul>
        )}
      </Load>
      {revoke && <Confirm title={`Cabut token ${revoke.label}?`} text="Agent yang memakai token ini langsung ditolak." action="Cabut token" onClose={() => setRevoke(null)} onYes={() => send(`/api/account/agents/${revoke.id}`, 'DELETE', undefined, 'Token dicabut.')} />}
    </Card>
  )
}

function Appearance() {
  const [mode, setMode] = useState<'sistem' | 'siang' | 'malam'>(() => (localStorage.getItem('orbit.theme') as 'siang' | 'malam') ?? 'sistem')
  const [density, setDensity] = useState<'lega' | 'padat'>(() => (localStorage.getItem('orbit.density') === 'padat' ? 'padat' : 'lega'))
  return (
    <Card title="Tampilan" note="Disimpan di browser ini.">
      <dl>
        <dt>Tema</dt>
        <dd><Segmented label="Tema" value={mode} onChange={(v) => { setMode(v); theme(v) }} options={[['sistem', 'Sistem'], ['siang', 'Siang'], ['malam', 'Malam']]} /></dd>
        <dt>Kerapatan</dt>
        <dd><Segmented label="Kerapatan" value={density} onChange={(v) => { setDensity(v); localStorage.setItem('orbit.density', v); document.documentElement.dataset.density = v }} options={[['lega', 'Lega'], ['padat', 'Padat']]} /></dd>
      </dl>
    </Card>
  )
}

export default function Settings(props: PageProps) {
  const wanted = new URLSearchParams(props.url.split('?')[1]).get('tab') as Tab | null
  const tab = tabs.some(([t]) => t === wanted) ? wanted! : 'keamanan'
  return (
    <>
      <div className="headline">
        <div><h1>Pengaturan</h1><p className="m">Akses, modul, dan sumber data.</p></div>
        <Segmented label="Bagian" value={tab} onChange={(t) => props.go(`/pengaturan?tab=${t}`)} options={tabs} />
      </div>
      {tab === 'keamanan' ? <Security {...props} /> : tab === 'modul' ? <Modules /> : tab === 'sumber' ? <SourceList /> : <Appearance />}
    </>
  )
}
