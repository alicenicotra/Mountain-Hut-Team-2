import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../src/shared/api/client.ts'
import type { Allergen } from '../../../src/booking/types/booking.ts'
import type { ActiveMenu, CreateDishRequest, CreateMenuRequest, Dish, Menu } from '../../../src/menus/types/menu.ts'

// Demo data and in-memory mock implementation moved from the old menus-api.ts
function createMockMenusApi() {
  const isMenuMockMode = import.meta.env.VITE_USE_MOCKS === 'true'

  const mockAllergens: Allergen[] = [
    { id: 1, name: 'Gluten' },
    { id: 2, name: 'Dairy' },
    { id: 3, name: 'Eggs' },
  ]
  const mockDishes: Dish[] = [
    { id: 1, name: 'Vegetable soup', description: 'Seasonal vegetables', course: 'APPETIZER' },
    { id: 2, name: 'Polenta with cheese', description: 'Traditional mountain dish', course: 'MAIN' },
    { id: 3, name: 'Grilled vegetables', description: null, course: 'SIDE' },
    { id: 4, name: 'Apple cake', description: null, course: 'DESSERT' },
    { id: 5, name: 'Lentil stew', description: null, course: 'MAIN' },
    { id: 6, name: 'Herbal tea', description: null, course: 'BEVERAGE' },
  ]
  const mockMenus: Menu[] = [
    { id: 1, name: 'Regular', type: 'TEMPLATE', dishes: [mockDishes[0], mockDishes[1], mockDishes[3], mockDishes[5]] },
    { id: 2, name: 'Vegan', type: 'TEMPLATE', dishes: [mockDishes[0], mockDishes[4], mockDishes[2], mockDishes[5]] },
    { id: 3, name: 'Vegetarian', type: 'TEMPLATE', dishes: [mockDishes[0], mockDishes[1], mockDishes[2], mockDishes[3]] },
    { id: 4, name: 'Vegetarian with tomini', type: 'MODIFIED', dishes: [mockDishes[0], mockDishes[1], mockDishes[2]] },
  ]

  async function getMenus(): Promise<ActiveMenu[]> {
    return mockMenus
      .filter((menu): menu is ActiveMenu => menu.type !== 'CANCELED')
      .map((menu) => ({
        ...menu,
        dishes: menu.dishes.map((dish) => ({ ...dish })),
      }))
  }

  async function getDishes(): Promise<Dish[]> {
    return mockDishes.map((dish) => ({ ...dish }))
  }

  async function getDishAllergens(): Promise<Allergen[]> {
    return mockAllergens.map((allergen) => ({ ...allergen }))
  }

  async function createMenu(input: CreateMenuRequest): Promise<{ id: number }> {
    const name = input.name.trim()
    if (!name) throw new ApiError(400, 'A menu name is required')
    if (mockMenus.some((menu) => menu.name.toLowerCase() === name.toLowerCase())) {
      throw new ApiError(409, 'A menu with this name already exists')
    }
    if (new Set(input.dishes).size !== input.dishes.length) {
      throw new ApiError(400, 'Each dish can only appear once in a menu')
    }
    const selected = input.dishes.map((id) => mockDishes.find((dish) => dish.id === id))
    if (selected.some((dish) => dish === undefined)) throw new ApiError(400, 'Unknown dish')
    const id = Math.max(0, ...mockMenus.map((menu) => menu.id)) + 1
    mockMenus.push({ id, name, type: 'MODIFIED', dishes: selected as Dish[] })
    return { id }
  }

  async function createDish(input: CreateDishRequest): Promise<Dish> {
    const name = input.name.trim()
    if (!name) throw new ApiError(400, 'A dish name is required')
    if (mockDishes.some((dish) => dish.name.toLowerCase() === name.toLowerCase())) {
      throw new ApiError(409, 'A dish with this name already exists')
    }
    const hasDuplicateAllergens = new Set(input.allergenIds).size !== input.allergenIds.length
    const hasUnknownAllergen = input.allergenIds.some((id) => !mockAllergens.some((allergen) => allergen.id === id))
    if (hasDuplicateAllergens || hasUnknownAllergen) {
      throw new ApiError(400, 'Invalid allergen IDs')
    }
    const id = Math.max(0, ...mockDishes.map((dish) => dish.id)) + 1
    const dish: Dish = { id, name, description: input.description, course: input.course }
    mockDishes.push(dish)
    return { ...dish }
  }

  return {
    isMenuMockMode,
    getMenus,
    getDishes,
    getDishAllergens,
    createMenu,
    createDish,
  }
}

type MenusApi = ReturnType<typeof createMockMenusApi>

// With VITE_USE_MOCKS=true the app works without a backend: the demo data
// must follow the same rules as the server, and never call it
describe('menus API with demo data', () => {
  let api: MenusApi
  const fetchMock = vi.fn()

  // A fresh copy of the mock API, so every test starts from the same demo data
  beforeEach(() => {
    vi.stubEnv('VITE_USE_MOCKS', 'true')
    vi.stubGlobal('fetch', fetchMock)
    api = createMockMenusApi()
  })

  afterEach(() => {
    expect(fetchMock).not.toHaveBeenCalled()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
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
