// The only place table elements are written. The table scrolls sideways inside its card.
import type { ComponentProps, ReactNode } from 'react'
import { Scroll } from './scroll'

export const Table = ({ label, children }: { label: string; children: ReactNode }) => (
  <Scroll label={label} axis="horizontal"><table>{children}</table></Scroll>
)
export const Head = ({ columns }: { columns: readonly (string | { text: string; num?: boolean; hidden?: boolean })[] }) => (
  <thead>
    <tr>
      {columns.map((c) => {
        const col = typeof c === 'string' ? { text: c } : c
        return <th key={col.text} scope="col" className={col.num ? 'num' : undefined}>{col.hidden ? <span className="sr">{col.text}</span> : col.text}</th>
      })}
    </tr>
  </thead>
)
export const Body = (props: ComponentProps<'tbody'>) => <tbody {...props} />
export const Row = ({ selected, ...props }: ComponentProps<'tr'> & { selected?: boolean }) => <tr aria-selected={selected} {...props} />
export const RowHead = (props: ComponentProps<'th'>) => <th scope="row" {...props} />
export const Cell = (props: Omit<ComponentProps<'td'>, 'title'>) => <td {...props} />
export const HeadCell = (props: Omit<ComponentProps<'th'>, 'title'>) => <th scope="col" {...props} />
export const TopRow = ({ children }: { children: ReactNode }) => <thead><tr>{children}</tr></thead>
