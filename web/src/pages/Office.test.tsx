import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, expect, it } from 'vitest'
import { officeWords, pageWords } from '../i18n'
import type { Content, Item, OfficePlugin } from '../office'
import { Lines, Words } from './Office'

beforeAll(async () => { await Promise.all([officeWords(), pageWords()]) })

const page = (content: Content, item: Partial<Item>) => {
  const p: OfficePlugin = { kind: 'gitlab', link: '', state: 'live', ok_at: 1, tried_at: 1, error: '', more: false, counts: {}, step: 'ready', content_at: content === 'off' ? 0 : 1, content }
  return renderToStaticMarkup(<><Words p={p} company={1} onUpdate={() => {}} /><Lines section="mr" items={[{ section: 'mr', ref: '!4', ...item }]} content={content} onRead={() => {}} /></>)
}

it('shows titles and descriptions when they are allowed', () => {
  const html = page('on', { title: 'Sample title', lead: 'Sample description' })
  expect(html).toContain('Sample title')
  expect(html).toContain('Sample description')
  expect(html).toContain('Titles and descriptions are sent')
  expect(html).toContain('Stop sending')
})

it('says why they are withheld and offers the switch', () => {
  const html = page('off', {})
  expect(html).toContain('Title withheld')
  expect(html).toContain('You have not allowed them for GitLab')
  expect(html).toContain('>Allow<')
})

it('tells a title on its way from one that an old connector can not send', () => {
  expect(page('pending', {})).toContain('Title comes with the next read')
  expect(page('old', {})).toContain('Update connector')
})
