import { Component, type ReactNode } from 'react'
import { t } from './i18n'
import { recovering } from './recover'
import { Button } from './ui/button'

/** Without this, React removes the whole app when one component throws and only the background is left. */
export class Boundary extends Component<{ children: ReactNode; full?: boolean }, { error: unknown; failed: boolean }> {
  state = { error: null as unknown, failed: false }
  static getDerivedStateFromError = (error: unknown) => ({ error, failed: true })

  render() {
    if (!this.state.failed) return this.props.children
    const { error } = this.state
    const body = recovering() ? <p className="m" role="status">{t('app.loading')}</p> : (
      <div role="alert" className="errorstate crash">
        <h2>{t('app.crashTitle')}</h2>
        <p className="m">{t('app.crashText')}</p>
        <code>{error instanceof Error ? error.message : String(error)}</code>
        <Button type="button" className="primary" onClick={() => location.reload()}>{t('app.reload')}</Button>
      </div>
    )
    return this.props.full ? <main className="center">{body}</main> : body
  }
}
