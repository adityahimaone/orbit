// How a mail is sorted without a language model: the owner's rules, then built-in ones, and
// only then (if switched on) Jev. Plain functions, so they can be tested and tried on old mail.

export const CATEGORIES = ['security', 'money', 'dev', 'personal', 'newsletter', 'promotion', 'social', 'other'] as const
export const LEVELS = ['urgent', 'important', 'normal', 'low'] as const
export type Category = (typeof CATEGORIES)[number]
export type Level = (typeof LEVELS)[number]
export type Letter = { from: string; subject: string; snippet: string; labels: string[] }
export type Rule = { id: number; field: 'from' | 'domain' | 'subject'; op: 'is' | 'contains'; value: string; category: Category; level: Level }
export type Sorted = { category: Category; level: Level; reason: string }

export const address = (from: string) => (/<([^<>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase()
export const domain = (from: string) => address(from).split('@')[1] ?? ''

export function matches(r: Pick<Rule, 'field' | 'op' | 'value'>, m: Pick<Letter, 'from' | 'subject'>) {
  const have = r.field === 'from' ? address(m.from) : r.field === 'domain' ? domain(m.from) : m.subject.toLowerCase()
  const want = r.value.trim().toLowerCase()
  if (!want) return false
  // A domain also covers its subdomains, never a longer name that only ends the same way.
  if (r.field === 'domain' && r.op === 'is') return have === want || have.endsWith(`.${want}`)
  return r.op === 'is' ? have === want : have.includes(want)
}

const SECURITY = /security alert|peringatan keamanan|new (sign[- ]?in|login)|suspicious|unauthori[sz]ed|compromised|password (was )?(changed|reset)|reset (your )?password|verification code|kode (verifikasi|otp)|\botp\b|two[- ]factor|mencurigakan|kata sandi/i
const ALARM = /suspicious|compromised|unauthori[sz]ed|security alert|peringatan keamanan|mencurigakan|leaked|bocor/i
const MONEY = /invoice|receipt|billing|payment|subscription|renew|expir|tagihan|pembayaran|jatuh tempo|struk|kuitansi|perpanjang|akan berakhir/i
const MONEY_ALARM = /(payment|charge|card).{0,20}(fail|declin)|overdue|past due|suspended|gagal (bayar|diproses)|tertunggak|ditangguhkan/i
const DEV_HOSTS = ['github.com', 'gitlab.com', 'vercel.com', 'cloudflare.com', 'sentry.io', 'npmjs.com', 'turso.tech', 'tailscale.com', 'typesafe.ai']
const BROKEN = /\bfail(ed|ure)?\b|\berror\b|\bdown\b|incident|outage|vulnerabilit|gagal/i
const MACHINE = /^(no-?reply|newsletter|news|digest|info|hello|marketing|notifications?|updates?)([+.@-]|$)/i

const inDomain = (from: string, hosts: string[]) => hosts.some((h) => domain(from) === h || domain(from).endsWith(`.${h}`))
const as = (category: Category, level: Level, reason: string): Sorted => ({ category, level, reason: `builtin:${reason}` })

function builtin(m: Letter): Sorted | null {
  const has = (l: string) => m.labels.includes(l)
  if (has('CATEGORY_PROMOTIONS')) return as('promotion', 'low', 'promotions')
  if (has('CATEGORY_SOCIAL')) return as('social', 'low', 'social')
  if (SECURITY.test(m.subject)) return as('security', ALARM.test(m.subject) ? 'urgent' : 'important', 'security')
  if (inDomain(m.from, DEV_HOSTS)) return as('dev', BROKEN.test(m.subject) ? 'important' : 'normal', 'dev')
  if (MONEY.test(m.subject)) return as('money', MONEY_ALARM.test(m.subject) ? 'urgent' : 'important', 'money')
  if ((has('CATEGORY_UPDATES') || has('CATEGORY_FORUMS')) && MACHINE.test(address(m.from).split('@')[0])) return as('newsletter', 'low', 'newsletter')
  if (has('CATEGORY_PERSONAL') && !MACHINE.test(address(m.from).split('@')[0])) return as('personal', has('IMPORTANT') ? 'important' : 'normal', 'personal')
  return null
}

/** Null when no rule knows the mail. */
export function sort(m: Letter, rules: Rule[]): Sorted | null {
  const own = rules.find((r) => matches(r, m))
  return own ? { category: own.category, level: own.level, reason: `rule:${own.id}` } : builtin(m)
}

/** Codes, reset links and long tokens are removed before anything is kept or sent anywhere. */
export function mask(text: string) {
  const coded = /\b(code|kode|otp|pin|passcode|verification|verifikasi)\b/i.test(text)
  return text
    .replace(/https?:\/\/([^\s/?#]+)[^\s]*/gi, '[link $1]')
    .replace(/\b[A-Za-z0-9_-]{24,}\b/g, (w) => (/\d/.test(w) && /[A-Za-z]/.test(w) ? '[token]' : w))
    .replace(/\b(\d[\d -]{2,8}\d)\b/g, (n) => (coded && !/^(19|20)\d\d$/.test(n) ? '[code]' : n))
}

const MONTH = 'jan(?:uary|uari)?|feb(?:ruary|ruari)?|mar(?:ch|et)?|apr(?:il)?|may|mei|june?|juni|july?|juli|aug(?:ust)?|agu(?:stus)?|sep(?:tember)?|o[ck]t(?:ober)?|nov(?:ember)?|de[cs](?:ember)?'

/** What can be read off a mail by pattern: the "summary" without a language model. */
export function facts(text: string) {
  const amount = /(?:\bRp|\bIDR|\bUSD|US\$|\$|€)\s?\d[\d.,]*/.exec(text)?.[0]
  const date = new RegExp(`\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b\\d{1,2}[/]\\d{1,2}[/]\\d{2,4}\\b|\\b\\d{1,2} (?:${MONTH})\\b(?: \\d{4})?`, 'i').exec(text)?.[0]
  const repo = /\b[A-Za-z0-9_.-]{1,39}\/[A-Za-z0-9_.-]{2,60}(?=[\]:#\s)]|$)/.exec(text)?.[0]
  return [amount, date, repo && !/^\d+\/\d+$/.test(repo) ? repo : undefined].filter((x): x is string => !!x)
}

/** A date the Renewal page can take, if the text holds one with its year or one that is still ahead. */
export function dueDate(text: string, now: number) {
  const iso = /\b\d{4}-\d{2}-\d{2}\b/.exec(text)?.[0]
  if (iso) return iso
  const m = new RegExp(`\\b(\\d{1,2}) (${MONTH})\\b(?: (\\d{4}))?`, 'i').exec(text)
  if (!m) return undefined
  const month = ['jan', 'feb', 'mar', 'apr', 'ma', 'jun', 'jul', 'au|ag', 'sep', 'o', 'nov', 'de'].findIndex((p, i) => new RegExp(`^(${i === 4 ? 'may|mei' : p})`, 'i').test(m[2]))
  if (month < 0) return undefined
  const today = new Date(now * 1000)
  const make = (y: number) => new Date(Date.UTC(y, month, Number(m[1])))
  let d = make(m[3] ? Number(m[3]) : today.getUTCFullYear())
  if (!m[3] && d.getTime() < today.getTime() - 86_400_000) d = make(today.getUTCFullYear() + 1)
  return d.getUTCDate() === Number(m[1]) ? d.toISOString().slice(0, 10) : undefined
}
