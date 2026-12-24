// Links to Bitwarden items. The Worker checks with this too, so that only an item id is ever stored.
export const ITEM = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** The address of one item on Bitwarden's own site, without anything else; null when it is not that. */
export function vaultLink(text: string): string | null {
  let u: URL
  try { u = new URL(text.trim()) } catch { return null }
  if (u.protocol !== 'https:' || u.port || u.username || u.password || !['vault.bitwarden.com', 'vault.bitwarden.eu'].includes(u.hostname)) return null
  const query = new URLSearchParams(u.hash.split('?')[1])
  const name = ['itemId', 'cipherId'].find((k) => ITEM.test(query.get(k) ?? ''))
  return name ? `https://${u.hostname}/#/vault?${name}=${query.get(name)}` : null
}
