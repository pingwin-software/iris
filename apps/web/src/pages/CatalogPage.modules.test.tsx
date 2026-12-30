// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen } from '@testing-library/react'
// Pages read cached queries, so each render gets a fresh QueryClient.
import { renderWithQueryClient as render } from '@/test/query'
import { MemoryRouter } from 'react-router-dom'
import '@testing-library/jest-dom/vitest'
import CatalogPage from './CatalogPage'
import { AuthContext } from '@/contexts/AuthContext'
import { ALL_MODULES, NO_MODULES, STOCK_ONLY, WithModules } from '@/test/modules'
import '@/i18n'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const article = {
  id: 'cat-4',
  code: 'ART-1',
  name: 'Papir 80g A3',
  kind: 'article',
  unit: 'tabak',
  purchasePrice: 1,
  salePrice: 2,
  isActive: true,
  stockOnHand: 620,
  minStock: 5,
}

describe('CatalogPage stock line and modules', () => {
  it.each([
    [NO_MODULES, false],
    [STOCK_ONLY, true],
    [ALL_MODULES, true],
  ])('with %j the "Na stanju" line is shown: %s', async (modules, shown) => {
    vi.stubGlobal('api', { getCatalogItems: vi.fn().mockResolvedValue({ items: [article], total: 1 }) })
    render(
      <MemoryRouter>
        <AuthContext.Provider value={{ currentUser: { id: 'u', username: 'admin', role: 'admin' }, onLogout: vi.fn() }}>
          <WithModules modules={modules}>
            <CatalogPage />
          </WithModules>
        </AuthContext.Provider>
      </MemoryRouter>,
    )
    expect(await screen.findByText('Papir 80g A3')).toBeInTheDocument()
    expect(screen.queryByTestId('catalog-stock') !== null).toBe(shown)
  })

  it('does not show a stock line when the API reports null (stock off server-side)', async () => {
    vi.stubGlobal('api', {
      getCatalogItems: vi.fn().mockResolvedValue({ items: [{ ...article, stockOnHand: null }], total: 1 }),
    })
    render(
      <MemoryRouter>
        <AuthContext.Provider value={{ currentUser: { id: 'u', username: 'admin', role: 'admin' }, onLogout: vi.fn() }}>
          <WithModules modules={ALL_MODULES}>
            <CatalogPage />
          </WithModules>
        </AuthContext.Provider>
      </MemoryRouter>,
    )
    expect(await screen.findByText('Papir 80g A3')).toBeInTheDocument()
    expect(screen.queryByTestId('catalog-stock')).not.toBeInTheDocument()
  })
})

describe('CatalogPage special items and refresh', () => {
  it('asks the API again on every visit and keeps the last rows on screen meanwhile', async () => {
    const added = { ...article, id: 's1', name: 'Ram po meri', isSpecial: true, stockOnHand: 0 }
    const getCatalogItems = vi
      .fn()
      .mockResolvedValueOnce({ items: [article], total: 1 })
      .mockResolvedValue({ items: [article, added], total: 2 })
    vi.stubGlobal('api', { getCatalogItems })
    const page = (shown: boolean): React.JSX.Element => (
      <MemoryRouter initialEntries={['/catalog?tab=special-article']}>
        <AuthContext.Provider value={{ currentUser: { id: 'u', username: 'admin', role: 'admin' }, onLogout: vi.fn() }}>
          <WithModules modules={ALL_MODULES}>{shown && <CatalogPage />}</WithModules>
        </AuthContext.Provider>
      </MemoryRouter>
    )
    const { rerender } = render(page(true))
    expect(await screen.findByText('Papir 80g A3')).toBeInTheDocument()
    expect(getCatalogItems).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'article', special: true }))

    rerender(page(false))
    rerender(page(true))
    expect(screen.getByText('Papir 80g A3')).toBeInTheDocument()
    expect(await screen.findByText('Ram po meri')).toBeInTheDocument()
    expect(screen.getByText('Poseban artikal')).toBeInTheDocument()
    // A special article nobody stocks shows no "Na stanju 0".
    expect(screen.getAllByTestId('catalog-stock')).toHaveLength(1)
  })
})
