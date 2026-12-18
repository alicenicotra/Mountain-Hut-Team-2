import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createDish,
  createMenu,
  getDishAllergens,
  getDishes,
  getMenus,
} from '../../../src/menus/api/menus-api.ts'
import type { Menu } from '../../../src/menus/types/menu.ts'

function fakeResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: '',
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response
}

function stubFetch(status: number, body: unknown) {
  const fetchMock = vi.fn().mockResolvedValue(fakeResponse(status, body))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

// Story MH-10: what the menu page asks to the backend
describe('menus API', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('getMenus calls GET /api/v1/menus and leaves out the canceled menus', async () => {
    const menu = (id: number, type: Menu['type']): Menu => ({ id, name: `Menu ${id}`, type, dishes: [] })
    const fetchMock = stubFetch(200, [menu(1, 'TEMPLATE'), menu(2, 'CANCELED'), menu(3, 'MODIFIED')])

    const menus = await getMenus()

    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/menus')
    expect(menus.map((m) => m.id)).toEqual([1, 3])
  })

  it('getDishes calls GET /api/v1/dishes', async () => {
    const dishes = [{ id: 1, name: 'Vegetable soup', description: null, course: 'APPETIZER' }]
    const fetchMock = stubFetch(200, dishes)

    await expect(getDishes()).resolves.toEqual(dishes)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/dishes')
  })

  it('getDishAllergens reads the allergens of the backend', async () => {
    const allergens = [{ id: 7, name: 'Celery' }]
    const fetchMock = stubFetch(200, allergens)

    await expect(getDishAllergens()).resolves.toEqual(allergens)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/allergens')
  })

  it('createMenu posts the menu to /api/v1/menus', async () => {
    const input = { name: 'Winter', type: 'MODIFIED' as const, dishes: [1, 2] }
    const fetchMock = stubFetch(201, { id: 9 })

    await expect(createMenu(input)).resolves.toEqual({ id: 9 })
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/menus',
      expect.objectContaining({ method: 'POST', body: JSON.stringify(input) }),
    )
  })

  it('createDish posts the dish with its allergens to /api/v1/dishes', async () => {
    const input = { name: 'Canederli', description: null, course: 'MAIN' as const, allergenIds: [1, 3] }
    const created = { id: 12, name: 'Canederli', description: null, course: 'MAIN' }
    const fetchMock = stubFetch(201, created)

    await expect(createDish(input)).resolves.toEqual(created)
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/dishes',
      expect.objectContaining({ method: 'POST', body: JSON.stringify(input) }),
    )
  })

  it('passes on the error of the server', async () => {
    stubFetch(409, { error: 'A menu with this name already exists' })

    await expect(createMenu({ name: 'Regular', type: 'MODIFIED', dishes: [] })).rejects.toMatchObject({
      status: 409,
      message: 'A menu with this name already exists',
    })
  })
})
