const paths = {
  home: <path d="M4 11l8-7 8 7v9H4zM10 20v-6h4v6" />,
  chart: <path d="M4 20h16M7 20v-7M12 20V5M17 20v-10" />,
  pulse: <path d="M3 12h4l3-7 4 14 3-7h4" />,
  board: <path d="M5 4h3v16H5zM10.5 4h3v11h-3zM16 4h3v7h-3z" />,
  dev: <><rect x="3" y="4" width="18" height="7" rx="1.5" /><rect x="3" y="13" width="18" height="7" rx="1.5" /><path d="M7 7.5h.01M7 16.5h.01" /></>,
  cloud: <path d="M7 18h10a4 4 0 0 0 .6-7.950A6 6 0 0 0 6.2 9.6 4.2 4.2 0 0 0 7 18z" />,
  git: <><circle cx="6" cy="5" r="2" /><circle cx="6" cy="19" r="2" /><circle cx="18" cy="8" r="2" /><path d="M6 7v10M18 10c0 4-6 3-11 7" /></>,
  ren: <><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M8 3v4M16 3v4" /></>,
  plug: <path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4" />,
  code: <path d="M8 8l-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14" />,
  log: <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />,
  set: <><path d="M10.2 5.5L10.5 2.9L13.5 2.9L13.8 5.5L15.3 6.2L17.3 4.5L19.5 6.7L17.8 8.7L18.5 10.2L21.1 10.5L21.1 13.5L18.5 13.8L17.8 15.3L19.5 17.3L17.3 19.5L15.3 17.8L13.8 18.5L13.5 21.1L10.5 21.1L10.2 18.5L8.7 17.8L6.7 19.5L4.5 17.3L6.2 15.3L5.5 13.8L2.9 13.5L2.9 10.5L5.5 10.2L6.2 8.7L4.5 6.7L6.7 4.5L8.7 6.2z" /><circle cx="12" cy="12" r="2.8" /></>,
  search: <><circle cx="11" cy="11" r="6" /><path d="M20 20l-4.500-4.500" /></>,
  lock: <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  side: <><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.400 1.400M5.6 18.4L7 17M17 7l1.4-1.400" /></>,
  grip: <path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" strokeWidth="2.600" />,
  down: <path d="M6 9l6 6 6-6" />,
  left: <path d="M15 6l-6 6 6 6" />,
  right: <path d="M9 6l6 6-6 6" />,
  size: <path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  plus: <path d="M12 5v14M5 12h14" />,
  edit: <><rect x="4" y="4" width="7" height="9" rx="1.500" /><rect x="13" y="4" width="7" height="5" rx="1.500" /><rect x="4" y="15" width="7" height="5" rx="1.500" /><rect x="13" y="11" width="7" height="9" rx="1.500" /></>,
  shield: <><path d="M12 3l8 3v5c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10V6z" /><path d="M9 12l2 2 4-4" /></>,
  key: <><circle cx="8" cy="15" r="4" /><path d="M11 12l8-8M16 7l3 3" /></>,
  updown: <path d="M8 9.500l4-4 4 4M8 14.500l4 4 4-4" />,
  sort: <path d="M8 5v14M5 16l3 3 3-3M16 19V5M13 8l3-3 3 3" />,
  sync: <path d="M20 11a8 8 0 0 0-14-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14 4l2-2M20 20v-5h-5" />,
  more: <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="2.600" />,
  brain: <path d="M12 6a3 3 0 0 0-6 .5A3 3 0 0 0 4.500 12 3 3 0 0 0 7 17.500a2.500 2.500 0 0 0 5 0zM12 6a3 3 0 0 1 6 .5 3 3 0 0 1 1.500 5.500 3 3 0 0 1-2.500 5.500 2.500 2.500 0 0 1-5 0M12 6v11.500" />,
  jev: <><path d="M12 3l9 9-9 9-9-9z" /><path d="M8.5 12l2.500 2.500 4.500-5" /></>,
  mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M4 7l8 6 8-6" /></>,
  db: <><ellipse cx="12" cy="6" rx="8" ry="3" /><path d="M4 6v12c0 1.700 3.600 3 8 3s8-1.300 8-3V6M4 12c0 1.700 3.600 3 8 3s8-1.300 8-3" /></>,
  bell: <><path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4" /></>,
  out: <path d="M14 4h5v16h-5M10 8l-4 4 4 4M6 12h9" />,
}

export type IconName = keyof typeof paths

export const Icon = ({ name, size = 18 }: { name: IconName; size?: number }) => (
  <svg className="ic" aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>
)
