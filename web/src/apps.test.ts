import { beforeEach, expect, test } from 'vitest'
import { attentionTitle, causeText, duration, percent } from './format'
import { pageWords, setLang } from './i18n'
import en from './i18n/en'
import pages from './i18n/pages.en'
import { slotMark } from './ui/strip'

beforeEach(() => setLang('en'))

test('percent rounds down, so one failure never reads as 100%', () => {
  expect(percent(99.999)).toBe('99.99%')
  expect(percent(100)).toBe('100%')
  expect(percent(null)).toBe('—')
})

test('duration uses the two largest units', () => {
  expect(duration(30)).toBe('0 mins')
  expect(duration(3 * 3600 + 5 * 60)).toBe('3 hrs 5 mins')
  expect(duration(2 * 86400 + 59)).toBe('2 days')
})

test('a bar is empty when nothing was measured, and never good with an outage in it', () => {
  expect(slotMark(null)).toBe('none')
  expect(slotMark([0, 0, 0])).toBe('none')
  expect(slotMark([1440, 0, 0])).toBe('ok')
  expect(slotMark([1439, 0, 1])).toBe('warn')
  expect(slotMark([1400, 0, 40])).toBe('danger')
})

test('every cause the Worker can send has a sentence and an alert title', async () => {
  await pageWords()
  for (const cause of ['route', 'app', 'no_answer', 'vps', 'http', 'slow', 'stale', 'content', 'unit']) {
    expect(Object.keys(pages.apps.cause)).toContain(cause)
    expect(attentionTitle(`app_${cause}`, { name: 'x', count: 2 })).not.toBe(`app_${cause}`)
  }
  expect(causeText('http', 'HTTP 500')).toBe('The app answers with an error. (HTTP 500)')
})
