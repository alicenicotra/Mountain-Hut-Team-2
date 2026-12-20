import { test, expect, type Page } from "@playwright/test";
import { SUGGESTED_ROUTES } from "../../src/hikes/utils/suggested-routes.ts";
import {
  apiLogIn,
  dayFromToday,
  EMPLOYEE,
  logIn,
  registerAndLoginHiker,
  registerHiker,
  unique,
} from "../utils.ts";
import { clickNavMenuItem } from "./navbar.ts";

// A local "YYYY-MM-DDTHH:MM" as the instant the backend stores
const asIso = (local: string) => new Date(local).toISOString();

// Logs in as a new hiker and opens the register page
async function openAsNewHiker(page: Page) {
  await registerAndLoginHiker(page);
  await page.getByRole("link", { name: "Register a hike" }).click();
  await expect(page).toHaveURL(/\/hikes$/);
}

async function myHikes(page: Page) {
  const res = await page.request.get("/api/v1/hikes/mine");
  expect(res.status()).toBe(200);
  return res.json();
}

async function hikeParty(page: Page, hikeId: number) {
  const res = await page.request.get(`/api/v1/hikes/${hikeId}/party-members`);
  expect(res.status()).toBe(200);
  return res.json();
}

const field = {
  destination: (page: Page) => page.getByLabel("Destination", { exact: true }),
  route: (page: Page) => page.getByLabel("Route details"),
  stop: (page: Page) => page.getByLabel(/Stops along the way/),
  departure: (page: Page) => page.getByLabel("Departure", { exact: true }),
  expectedReturn: (page: Page) => page.getByLabel("Expected return"),
  contact: (page: Page) => page.getByLabel(/Emergency contact/),
  partySize: (page: Page) => page.locator("#partySize"),
  increaseParty: (page: Page) =>
    page.getByRole("button", { name: "Increase party size" }),
  decreaseParty: (page: Page) =>
    page.getByRole("button", { name: "Decrease party size" }),
  addMember: (page: Page) => page.getByRole("button", { name: "Add member" }),
  memberGroup: (page: Page, n: number) =>
    page.getByRole("group", { name: `Member ${n}` }),
};
const registerButton = (page: Page) =>
  page.getByRole("button", { name: "Register hike" });

test.describe("who can register a hike (MH-20)", () => {
  test("a guest is sent to the login", async ({ page }) => {
    await page.goto("/hikes");
    await expect(page).toHaveURL(/\/login/);

    await page.goto("/my-hikes");
    await expect(page).toHaveURL(/\/login/);
  });

  test("staff do not see the hike pages", async ({ page }) => {
    await logIn(page, EMPLOYEE.email, EMPLOYEE.password);
    await expect(
      page.getByRole("link", { name: "Register a hike" }),
    ).toHaveCount(0);
    await expect(page.getByRole("link", { name: "My hikes" })).toHaveCount(0);

    await page.goto("/hikes");

    await expect(page).not.toHaveURL(/\/hikes$/);
    await expect(registerButton(page)).toHaveCount(0);
  });
});

test.describe("registering a hike (MH-20)", () => {
  test("registers a hike with its own route, stops and contact", async ({
    page,
  }) => {
    await openAsNewHiker(page);
    const day = dayFromToday(1);
    const destination = unique("Bivouac");
    const route = "Up the valley path to the old bivouac and back the same way";

    await field.destination(page).fill(destination);
    await field.route(page).fill(route);
    await field.stop(page).fill("Old mill");
    await field.stop(page).press("Enter");
    await field.stop(page).fill("Bridge");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await field.departure(page).fill(`${day}T08:00`);
    await page.getByRole("button", { name: "5 h", exact: true }).click();
    await field.contact(page).fill("+39 333 123 4567");

    await expect(field.expectedReturn(page)).toHaveValue(`${day}T13:00`);
    await expect(page.getByText(/out for 5 h/)).toBeVisible();

    await registerButton(page).click();

    await expect(page.getByRole("status")).toContainText(
      `Hike to ${destination} registered.`,
    );
    await expect(field.destination(page)).toHaveValue("");

    // Saved for real, with the times as instants
    const saved = (await myHikes(page)).find(
      (hike: { destination: string }) => hike.destination === destination,
    );
    expect(saved).toMatchObject({
      routeDescription: route,
      intermediatePoints: ["Old mill", "Bridge"],
      emergencyContactPhone: "+39 333 123 4567",
      departureAt: asIso(`${day}T08:00`),
      expectedReturnAt: asIso(`${day}T13:00`),
    });

    // And shown in My hikes
    await page.getByRole("link", { name: "See my hikes" }).click();
    await expect(page).toHaveURL(/\/my-hikes/);
    const upcoming = page.getByRole("tabpanel", { name: "Upcoming hikes" });
    await expect(upcoming.getByText(destination)).toBeVisible();
    await expect(upcoming.getByText("Via Old mill → Bridge")).toBeVisible();
    await expect(
      upcoming.getByText("Emergency contact: +39 333 123 4567"),
    ).toBeVisible();
  });

  test("registers a hike with a suggested route", async ({ page }) => {
    test.skip(
      SUGGESTED_ROUTES.length === 0,
      "No suggested routes to choose from",
    );
    const suggested = SUGGESTED_ROUTES[0];
    await openAsNewHiker(page);

    await page
      .getByRole("button", { name: new RegExp(suggested.name) })
      .click();

    await expect(field.destination(page)).toHaveValue(suggested.destination);
    await expect(field.route(page)).toHaveValue(suggested.description);
    const departure = await field.departure(page).inputValue();
    const expectedReturn = await field.expectedReturn(page).inputValue();
    expect(Date.parse(expectedReturn) - Date.parse(departure)).toBe(
      suggested.hours * 60 * 60 * 1000,
    );

    await registerButton(page).click();

    await expect(page.getByRole("status")).toContainText(
      `Hike to ${suggested.destination} registered.`,
    );
    const [saved] = await myHikes(page);
    expect(saved).toMatchObject({
      destination: suggested.destination,
      routeDescription: suggested.description,
      intermediatePoints: suggested.points,
    });
  });

  test("does not register an incomplete hike, and the error goes away when fixed", async ({
    page,
  }) => {
    await openAsNewHiker(page);

    await registerButton(page).click();

    await expect(page.getByRole("alert")).toHaveText("Enter your destination.");

    await field.destination(page).fill("Lake");
    await expect(page.getByRole("alert")).toHaveCount(0);

    expect(await myHikes(page)).toEqual([]);
  });

  test("does not register a hike that returns before it departs", async ({
    page,
  }) => {
    await openAsNewHiker(page);
    const day = dayFromToday(1);

    await field.destination(page).fill("Lake");
    await field.route(page).fill("Lake loop");
    await field.departure(page).fill(`${day}T10:00`);
    await field.expectedReturn(page).fill(`${day}T09:00`);

    await expect(
      page.getByText("The expected return must be after the departure."),
    ).toBeVisible();

    await registerButton(page).click();

    await expect(page.getByRole("alert")).toHaveText(
      "Expected return must be after departure.",
    );
    expect(await myHikes(page)).toEqual([]);
  });

  test("a hiker does not see another hiker's hikes", async ({
    page,
    request,
  }) => {
    // Another hiker registers a hike, with their own API session
    const otherHiker = await registerHiker(request);
    await apiLogIn(request, otherHiker);
    const otherDestination = unique("Glacier");
    const day = dayFromToday(1);
    const created = await request.post("/api/v1/hikes", {
      data: {
        departureAt: asIso(`${day}T09:00`),
        expectedReturnAt: asIso(`${day}T15:00`),
        destination: otherDestination,
        routeDescription: "Somewhere else",
      },
    });
    expect(created.status()).toBe(201);

    await openAsNewHiker(page);
    await clickNavMenuItem(page, "User menu", "My hikes");

    await expect(
      page.getByText("You haven't registered any hikes yet."),
    ).toBeVisible();
    await expect(page.getByText(otherDestination)).toHaveCount(0);
  });

  test("does not register a hike that already departed", async ({ page }) => {
    await openAsNewHiker(page);
    const yesterday = dayFromToday(-1);

    await field.destination(page).fill("Lake");
    await field.route(page).fill("Lake loop");
    await field.departure(page).fill(`${yesterday}T08:00`);
    await field.expectedReturn(page).fill(`${yesterday}T12:00`);
    await registerButton(page).click();

    await expect(page.getByRole("alert")).toHaveText(
      "Departure must be in the future.",
    );
    expect(await myHikes(page)).toEqual([]);
  });
});

test.describe("registering party members (MH-23)", () => {
  test("registers a hike with party size and named companions, and shows them in My hikes", async ({
    page,
  }) => {
    await openAsNewHiker(page);
    const day = dayFromToday(1);
    const destination = unique("Refuge");

    await field.destination(page).fill(destination);
    await field.route(page).fill("Ridge trail to the refuge");
    await field.departure(page).fill(`${day}T08:00`);
    await page.getByRole("button", { name: "5 h", exact: true }).click();

    await field.increaseParty(page).click();
    await field.increaseParty(page).click();
    await field.increaseParty(page).click();
    await expect(field.partySize(page)).toHaveValue("4");
    await expect(
      page.getByText("0 of 3 companions named – details are optional"),
    ).toBeVisible();

    await field.addMember(page).click();
    const member1 = field.memberGroup(page, 1);
    await member1.getByLabel("Name", { exact: true }).fill("Anna");
    await member1.getByLabel("Surname (optional)").fill("Rossi");
    await member1.getByLabel("Phone (optional)").fill("+39 333 111 2222");

    await field.addMember(page).click();
    const member2 = field.memberGroup(page, 2);
    await member2.getByLabel("Name", { exact: true }).fill("Marco");

    await expect(
      page.getByText("2 of 3 companions named – details are optional"),
    ).toBeVisible();

    await registerButton(page).click();

    await expect(page.getByRole("status")).toContainText(
      `Hike to ${destination} registered.`,
    );
    await expect(field.partySize(page)).toHaveValue("1");

    const saved = (await myHikes(page)).find(
      (hike: { destination: string }) => hike.destination === destination,
    );
    expect(saved).toMatchObject({ partySize: 4 });

    const party = await hikeParty(page, saved.id);
    expect(party).toMatchObject({
      partySize: 4,
      members: [
        { name: "Anna", surname: "Rossi", phoneNumber: "+39 333 111 2222" },
        { name: "Marco", surname: null, phoneNumber: null },
      ],
    });

    await page.getByRole("link", { name: "See my hikes" }).click();
    await expect(page).toHaveURL(/\/my-hikes/);
    const upcoming = page.getByRole("tabpanel", { name: "Upcoming hikes" });
    await expect(upcoming.getByText(destination)).toBeVisible();
    await expect(upcoming.getByText("Party of 4")).toBeVisible();
    await expect(upcoming.getByText("2 of 3 companions named")).toBeVisible();

    const membersList = upcoming.getByRole("list", { name: "Party members" });
    await expect(membersList.getByText("Anna Rossi")).toBeVisible();
    await expect(membersList.getByText("+39 333 111 2222")).toBeVisible();
    await expect(membersList.getByText("Marco")).toBeVisible();
  });

  test("updates party size and companions before the hike starts (MH-23)", async ({
    page,
  }) => {
    await openAsNewHiker(page);
    const day = dayFromToday(1);
    const destination = unique("Ridge");

    await field.destination(page).fill(destination);
    await field.route(page).fill("Ridge path and back");
    await field.departure(page).fill(`${day}T08:00`);
    await page.getByRole("button", { name: "5 h", exact: true }).click();

    await field.increaseParty(page).click();
    await field.addMember(page).click();
    const member1 = field.memberGroup(page, 1);
    await member1.getByLabel("Name", { exact: true }).fill("Anna");
    await member1.getByLabel("Phone (optional)").fill("+39 333 111 2222");

    await registerButton(page).click();
    await expect(page.getByRole("status")).toContainText(
      `Hike to ${destination} registered.`,
    );

    const saved = (await myHikes(page)).find(
      (hike: { destination: string }) => hike.destination === destination,
    );

    await page.getByRole("link", { name: "See my hikes" }).click();
    await expect(page).toHaveURL(/\/my-hikes/);

    const upcoming = page.getByRole("tabpanel", { name: "Upcoming hikes" });
    await expect(upcoming.getByText(destination)).toBeVisible();
    await expect(upcoming.getByText("Party of 2")).toBeVisible();
    await upcoming.getByRole("button", { name: "Edit party" }).click();

    const dialog = page.getByRole("dialog", { name: "Edit party" });
    await expect(dialog).toBeVisible();
    const dialogMember1 = dialog.getByRole("group", { name: "Member 1" });
    await expect(
      dialogMember1.getByLabel("Name", { exact: true }),
    ).toHaveValue("Anna");
    await expect(
      dialogMember1.getByLabel("Phone (optional)"),
    ).toHaveValue("+39 333 111 2222");

    await dialog.getByRole("button", { name: "Increase party size" }).click();
    await expect(dialog.locator("#partySize")).toHaveValue("3");
    await dialogMember1
      .getByLabel("Phone (optional)")
      .fill("+39 333 999 8888");
    await dialog.getByRole("button", { name: "Add member" }).click();
    const dialogMember2 = dialog.getByRole("group", { name: "Member 2" });
    await dialogMember2.getByLabel("Name", { exact: true }).fill("Luca");

    await dialog.getByRole("button", { name: "Save party" }).click();

    await expect(page.getByRole("status")).toContainText(
      `Party updated for "${destination}".`,
    );
    await expect(dialog).toHaveCount(0);
    await expect(upcoming.getByText("Party of 3")).toBeVisible();
    await expect(upcoming.getByText("2 of 2 companions named")).toBeVisible();
    const membersList = upcoming.getByRole("list", { name: "Party members" });
    await expect(membersList.getByText("Anna")).toBeVisible();
    await expect(membersList.getByText("+39 333 999 8888")).toBeVisible();
    await expect(membersList.getByText("Luca")).toBeVisible();

    const party = await hikeParty(page, saved.id);
    expect(party).toMatchObject({
      partySize: 3,
      members: [
        { name: "Anna", surname: null, phoneNumber: "+39 333 999 8888" },
        { name: "Luca", surname: null, phoneNumber: null },
      ],
    });
  });

  test("registers a hike with party size > 1 and no named companions", async ({
    page,
  }) => {
    await openAsNewHiker(page);
    const day = dayFromToday(1);
    const destination = unique("Col");

    await field.destination(page).fill(destination);
    await field.route(page).fill("Direct ascent to the col");
    await field.departure(page).fill(`${day}T09:00`);
    await page.getByRole("button", { name: "3 h", exact: true }).click();

    await field.increaseParty(page).click();
    await field.increaseParty(page).click();
    await expect(field.partySize(page)).toHaveValue("3");

    await registerButton(page).click();
    await expect(page.getByRole("status")).toContainText(
      `Hike to ${destination} registered.`,
    );

    await page.getByRole("link", { name: "See my hikes" }).click();
    await expect(page).toHaveURL(/\/my-hikes/);
    const upcoming = page.getByRole("tabpanel", { name: "Upcoming hikes" });
    await expect(upcoming.getByText(destination)).toBeVisible();
    await expect(upcoming.getByText("Party of 3")).toBeVisible();
    await expect(upcoming.getByText("no companions named")).toBeVisible();
    await expect(
      upcoming.getByRole("list", { name: "Party members" }),
    ).toHaveCount(0);
  });

  test('displays "Just you" in My hikes for a solo hike', async ({ page }) => {
    await openAsNewHiker(page);
    const day = dayFromToday(1);
    const destination = unique("Peak");

    await field.destination(page).fill(destination);
    await field.route(page).fill("Solo ridge hike");
    await field.departure(page).fill(`${day}T07:00`);
    await page.getByRole("button", { name: "3 h", exact: true }).click();
    await expect(field.partySize(page)).toHaveValue("1");

    await registerButton(page).click();
    await expect(page.getByRole("status")).toContainText(
      `Hike to ${destination} registered.`,
    );

    await page.getByRole("link", { name: "See my hikes" }).click();
    await expect(page).toHaveURL(/\/my-hikes/);
    const upcoming = page.getByRole("tabpanel", { name: "Upcoming hikes" });
    await expect(upcoming.getByText(destination)).toBeVisible();
    await expect(upcoming.getByText("Just you")).toBeVisible();
  });

  test("enforces party capacity and allows adding and removing members", async ({
    page,
  }) => {
    await openAsNewHiker(page);

    await field.increaseParty(page).click();
    await expect(field.partySize(page)).toHaveValue("2");
    await expect(field.addMember(page)).toBeEnabled();

    await field.addMember(page).click();
    await expect(field.memberGroup(page, 1)).toBeVisible();
    await expect(field.addMember(page)).toBeDisabled();
    await expect(field.decreaseParty(page)).toBeDisabled();
    await expect(
      page.getByText(/Remove a member to make the party smaller\./),
    ).toBeVisible();

    await field
      .memberGroup(page, 1)
      .getByRole("button", { name: "Remove member 1" })
      .click();
    await expect(field.memberGroup(page, 1)).toHaveCount(0);
    await expect(field.addMember(page)).toBeEnabled();
    await expect(field.decreaseParty(page)).toBeEnabled();
  });

  test("validates companion name and phone number before registering", async ({
    page,
  }) => {
    await openAsNewHiker(page);
    const day = dayFromToday(1);

    await field.destination(page).fill("Summit");
    await field.route(page).fill("Main path");
    await field.departure(page).fill(`${day}T08:00`);
    await page.getByRole("button", { name: "3 h", exact: true }).click();

    await field.increaseParty(page).click();
    await field.addMember(page).click();
    await registerButton(page).click();

    await expect(page.getByRole("alert")).toHaveText(
      "Enter a name or remove member 1.",
    );

    const member1 = field.memberGroup(page, 1);
    await member1.getByLabel("Name", { exact: true }).fill("Luca");
    await member1.getByLabel("Phone (optional)").fill("12");
    await registerButton(page).click();

    await expect(page.getByRole("alert")).toHaveText(
      "The phone of member 1 must be between 3 and 40 characters.",
    );
    expect(await myHikes(page)).toEqual([]);
  });
});
