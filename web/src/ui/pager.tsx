import { Pagination, PaginationEllipsis, PaginationItem, PaginationLink, PaginationList, PaginationNext, PaginationPrevious } from '@ui-sdk/react/pagination'
import { t } from '../i18n'
import { Icon } from './icons'

export function Pager({ page, pages, onChange }: { page: number; pages: number; onChange: (page: number) => void }) {
  if (pages < 2) return null
  return (
    <Pagination className="pager" aria-label={t('logs.pages')} page={page} pageCount={pages} onPageChange={(p) => onChange(p)}>
      <PaginationList>
        {({ items }) => (
          <>
            <PaginationItem><PaginationPrevious className="icon" aria-label={t('logs.previous')}><Icon name="left" size={16} /></PaginationPrevious></PaginationItem>
            {items.map((item) => (
              <PaginationItem key={item}>
                {typeof item === 'number' ? <PaginationLink className="icon" page={item} /> : <PaginationEllipsis>…</PaginationEllipsis>}
              </PaginationItem>
            ))}
            <PaginationItem><PaginationNext className="icon" aria-label={t('logs.next')}><Icon name="right" size={16} /></PaginationNext></PaginationItem>
          </>
        )}
      </PaginationList>
    </Pagination>
  )
}
