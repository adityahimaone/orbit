/** Words that name a service. The first that matches wins, so the narrower names come first. */
const names: [RegExp, string][] = [
  [/\bt3[ -]?code\b/, 't3code'], [/\bclaude[ -]code\b/, 'claude-code'], [/\b(claude|anthropic)\b/, 'claude'], [/\bcodex\b/, 'codex'], [/\b(chatgpt|openai)\b/, 'chatgpt'],
  [/\bopen[ -]?code\b/, 'opencode'], [/\b(antigravity|agy)\b/, 'antigravity'], [/\bgemini\b/, 'gemini'], [/\bcommand[ -]?code\b/, 'commandcode'], [/\bgrok\b/, 'grok'], [/\bcursor\b/, 'cursor'], [/^pi$/, 'pi'], [/\bcopilot\b/, 'githubcopilot'], [/\b(dsh|deepseek)\b/, 'dsh'], [/\bmuse\b/, 'muse'],
  [/\b(cloudflare|d1|r2)\b/, 'cloudflare'], [/\bgithub\b/, 'github'], [/\bgitlab\b/, 'gitlab'], [/\bbitwarden\b/, 'bitwarden'], [/\btailscale\b/, 'tailscale'], [/\btelegram\b/, 'telegram'],
  [/\bturso\b/, 'turso'], [/\bvercel\b/, 'vercel'], [/\bsupabase\b/, 'supabase'], [/\bnotion\b/, 'notion'], [/\blinear\b/, 'linear'], [/\bfigma\b/, 'figma'], [/\bsentry\b/, 'sentry'],
  [/\btodoist\b/, 'todoist'], [/\bhugging ?face\b/, 'huggingface'], [/\bobsidian\b/, 'obsidian'], [/\bdiscord\b/, 'discord'], [/\bspotify\b/, 'spotify'], [/\bgmail\b/, 'gmail'],
  [/\bubuntu\b/, 'ubuntu'], [/\bdebian\b/, 'debian'], [/\blinux\b/, 'linux'], [/\bwindows\b/, 'windows'], [/\b(macos|mac|macbook|ios|iphone|ipad|darwin|apple|tvos)\b/, 'apple'],
]

export function brandKey(text: string): string {
  const s = text.toLowerCase()
  return names.find(([word]) => word.test(s))?.[1] ?? ''
}
