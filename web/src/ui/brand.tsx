// Logos of the apps in the catalogue, from Simple Icons (CC0). Others get their first letter.
import { siCloudflare, siFigma, siGithub, siGmail, siGooglecalendar, siGoogledocs, siGoogledrive, siGooglesheets, siGoogleslides, siGoogletasks, siHuggingface, siLinear, siNotion, siSentry, siSupabase, siTodoist, siVercel } from 'simple-icons'

const logos: Record<string, { path: string; hex: string }> = {
  gmail: siGmail, 'google-drive': siGoogledrive, 'google-calendar': siGooglecalendar, 'google-docs': siGoogledocs, 'google-sheets': siGooglesheets, 'google-slides': siGoogleslides, 'google-tasks': siGoogletasks,
  github: siGithub, figma: siFigma, cloudflare: siCloudflare, vercel: siVercel, notion: siNotion, linear: siLinear, todoist: siTodoist, sentry: siSentry, supabase: siSupabase, huggingface: siHuggingface,
}
// Near-black logos would disappear at night, so they take the text colour.
const PLAIN = new Set(['github', 'vercel', 'notion', 'sentry'])

export function Brand({ app, name }: { app: string; name: string }) {
  const logo = logos[app]
  return (
    <span className="brand" aria-hidden="true">
      {logo ? <svg viewBox="0 0 24 24" width="20" height="20" fill={PLAIN.has(app) ? 'currentColor' : `#${logo.hex}`}><path d={logo.path} /></svg> : name.slice(0, 1).toUpperCase()}
    </span>
  )
}
