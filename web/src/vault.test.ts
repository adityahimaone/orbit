import { expect, it } from 'vitest'
import { vaultLink } from './vault'

it('keeps only the item id of a Bitwarden address', () => {
  const id = '1f0c4a52-7a0e-4d0b-9a53-b05a0123abcd'
  expect(vaultLink(` https://vault.bitwarden.com/#/vault?search=my%20bank&itemId=${id}&action=view `)).toBe(`https://vault.bitwarden.com/#/vault?itemId=${id}`)
  expect(vaultLink(`https://vault.bitwarden.eu/#/vault?cipherId=${id}`)).toBe(`https://vault.bitwarden.eu/#/vault?cipherId=${id}`)
  for (const bad of ['', 'x', `http://vault.bitwarden.com/#/vault?itemId=${id}`, `https://vault.bitwarden.com.evil.dev/#/vault?itemId=${id}`, `https://me@vault.bitwarden.com/#/vault?itemId=${id}`, 'https://vault.bitwarden.com/#/vault?itemId=hunter2', 'https://vault.bitwarden.com/#/vault']) expect(vaultLink(bad)).toBeNull()
})
