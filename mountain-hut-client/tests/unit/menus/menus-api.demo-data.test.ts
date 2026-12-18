import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type MenusApi = typeof import('../../../src/menus/api/menus-api.ts')

// With VITE_USE_MOCKS=true the app works without a backend: the demo data
// must follow the same rules as the server, and never call it
describe('menus API with demo data', () => {
  let api: MenusApi
  const fetchMock = vi.fn()

  // A fresh copy of the module, so every test starts from the same demo data
  beforeEach(async () => {
    vi.stubEnv('VITE_USE_MOCKS', 'true')
    vi.stubGlobal('fetch', fetchMock)
    vi.resetModules()
    api = await import('../../../src/menus/api/menus-api.ts')
  })

  afterEach(() => {
    expect(fetchMock).not.toHaveBeenCalled()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('has menus, dishes and allergens to show', async () => {
    expect(api.isMenuMockMode).toBe(true)
    expect((await api.getMenus()).map((menu) => menu.name)).toContain('Vegetarian')
    expect((await api.getDishes()).map((dish) => dish.name)).toContain('Vegetable soup')
    expect((await api.getDishAllergens()).map((allergen) => allergen.name)).toContain('Gluten')
  })

  it('gives copies: changing a result does not change the demo data', async () => {
    const [dish] = await api.getDishes()
    dish.name = 'Changed'
    const [menu] = await api.getMenus()
    menu.dishes[0].name = 'Changed'

    expect((await api.getDishes())[0].name).toBe('Vegetable soup')
    expect((await api.getMenus())[0].dishes[0].name).toBe('Vegetable soup')
  })

  it('adds a new menu, with the dishes in the chosen order', async () => {
    const { id } = await api.createMenu({ name: '  Winter  ', type: 'MODIFIED', dishes: [4, 1] })

    const created = (await api.getMenus()).find((menu) => menu.id === id)
    expect(created).toMatchObject({ name: 'Winter', type: 'MODIFIED' })
    expect(created?.dishes.map((dish) => dish.name)).toEqual(['Apple cake', 'Vegetable soup'])
  })

  it.each([
    ['an empty name', { name: '   ', dishes: [1] }, 400, 'A menu name is required'],
    ['a name already used, in any case', { name: 'VEGAN', dishes: [1] }, 409, 'A menu with this name already exists'],
    ['the same dish twice', { name: 'Winter', dishes: [1, 1] }, 400, 'Each dish can only appear once in a menu'],
    ['a dish that does not exist', { name: 'Winter', dishes: [999] }, 400, 'Unknown dish'],
  ])('refuses a menu with %s', async (_case, input, status, message) => {
    const before = await api.getMenus()

    await expect(api.createMenu({ type: 'MODIFIED', ...input })).rejects.toMatchObject({ status, message })
    expect(await api.getMenus()).toEqual(before)
  })

  it('adds a new dish', async () => {
    const dish = await api.createDish({ name: ' Canederli ', description: 'In broth', course: 'MAIN', allergenIds: [1, 3] })

    expect(dish).toMatchObject({ name: 'Canederli', description: 'In broth', course: 'MAIN' })
    expect(await api.getDishes()).toContainEqual(dish)
  })

  it.each([
    ['an empty name', { name: ' ', allergenIds: [] }, 400, 'A dish name is required'],
    ['a name already used, in any case', { name: 'apple CAKE', allergenIds: [] }, 409, 'A dish with this name already exists'],
    ['the same allergen twice', { name: 'Canederli', allergenIds: [1, 1] }, 400, 'Invalid allergen IDs'],
    ['an allergen that does not exist', { name: 'Canederli', allergenIds: [999] }, 400, 'Invalid allergen IDs'],
  ])('refuses a dish with %s', async (_case, input, status, message) => {
    const before = await api.getDishes()

    await expect(api.createDish({ description: null, course: 'MAIN', ...input })).rejects.toMatchObject({ status, message })
    expect(await api.getDishes()).toEqual(before)
  })
})
