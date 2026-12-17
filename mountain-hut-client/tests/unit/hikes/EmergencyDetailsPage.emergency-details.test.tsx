import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import EmergencyDetailsPage from "../../../src/hikes/pages/EmergencyDetailsPage.tsx";
import { getHikeEmergencyDetails } from "../../../src/hikes/api/hikes-api.ts";
import { emergencyDetailsText } from "../../../src/hikes/utils/emergency-text.ts";
import { ApiError } from "../../../src/shared/api/client.ts";
import { emergencyDetails, notOverdue } from "./emergency-details.fixture.ts";

vi.mock("../../../src/hikes/api/hikes-api.ts", () => ({
  getHikeEmergencyDetails: vi.fn(),
}));

const getDetails = vi.mocked(getHikeEmergencyDetails);

function renderPage(id = "42") {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={[`/employee/hikes/${id}/emergency`]}>
      <Routes>
        <Route path="/employee/hikes/:id/emergency" element={<EmergencyDetailsPage />} />
      </Routes>
    </MemoryRouter>,
  );
  return { user };
}

const group = (name: string) => screen.getByRole("region", { name });

describe("EmergencyDetailsPage (MH-260)", () => {
  beforeEach(() => {
    getDetails.mockReset();
  });

  it("shows every section of the hike from the API", async () => {
    getDetails.mockResolvedValue(emergencyDetails());
    renderPage();

    expect(await screen.findByRole("heading", { name: "Emergency details · Giulia Verdi" })).toBeInTheDocument();
    expect(getDetails).toHaveBeenCalledWith(42);
    expect(screen.getByText("OVERDUE by 3 hours")).toBeInTheDocument();

    const hiker = group("Hiker");
    expect(within(hiker).getByText("Giulia Verdi")).toBeInTheDocument();
    expect(within(hiker).getByRole("link", { name: "+39 333 987 6543" })).toHaveAttribute("href", "tel:+393339876543");

    expect(within(group("Emergency contact")).getByRole("link", { name: "+39 333 999 8877" })).toHaveAttribute(
      "href",
      "tel:+393339998877",
    );

    const party = group("Party");
    expect(within(party).getByText("3 (hiker included)")).toBeInTheDocument();
    const members = within(party).getByRole("list", { name: "Party members" });
    expect(within(members).getByText("Marco Bianchi")).toBeInTheDocument();
    expect(within(members).getByRole("link", { name: "+39 333 111 2222" })).toHaveAttribute("href", "tel:+393331112222");
    expect(within(members).getByText("Luca")).toBeInTheDocument();

    const hike = group("Hike");
    expect(within(hike).getByText("Rifugio Quintino Sella")).toBeInTheDocument();
    expect(within(hike).getByText("Sentiero del Lago Verde")).toBeInTheDocument();
    expect(within(hike).getByText("Pian del Re → Lago Verde")).toBeInTheDocument();

    const times = group("Times");
    expect(within(times).getByText("Departure")).toBeInTheDocument();
    expect(within(times).getByText("Expected return")).toBeInTheDocument();
    expect(within(times).getByText("3 hours")).toBeInTheDocument();
    expect(within(times).getByText("Not yet")).toBeInTheDocument();
    expect(within(times).getByText("Overdue alerts sent")).toBeInTheDocument();
  });

  it("says Not provided for missing optional fields and hides the overdue rows", async () => {
    getDetails.mockResolvedValue(
      emergencyDetails({
        hiker: { name: "Giulia", surname: null, phoneNumber: null },
        emergencyContactPhone: null,
        intermediatePoints: [],
        partySize: 2,
        partyMembers: [],
        overdue: notOverdue,
      }),
    );
    renderPage();

    expect(await screen.findByRole("heading", { name: "Emergency details · Giulia" })).toBeInTheDocument();
    expect(within(group("Hiker")).getByText("Not provided")).toBeInTheDocument();
    expect(within(group("Emergency contact")).getByText("Not provided")).toBeInTheDocument();
    expect(within(group("Party")).getByText("No companions named")).toBeInTheDocument();
    expect(within(group("Hike")).getByText("None")).toBeInTheDocument();
    expect(screen.getByText("On the mountain")).toBeInTheDocument();
    expect(screen.queryByText("Overdue by")).not.toBeInTheDocument();
    expect(screen.queryByText("Overdue alerts sent")).not.toBeInTheDocument();
  });

  it("copies the plain-text summary", async () => {
    const details = emergencyDetails();
    getDetails.mockResolvedValue(details);
    const { user } = renderPage();
    const writeText = vi.spyOn(navigator.clipboard, "writeText");

    await user.click(await screen.findByRole("button", { name: "Copy details" }));

    expect(writeText).toHaveBeenCalledWith(emergencyDetailsText(details));
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Copied. You can paste the details into a message.");
  });

  it("prints the page", async () => {
    getDetails.mockResolvedValue(emergencyDetails());
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    const { user } = renderPage();

    await user.click(await screen.findByRole("button", { name: "Print" }));

    expect(print).toHaveBeenCalledOnce();
  });

  it("shows the error and loads again on Retry", async () => {
    getDetails.mockRejectedValueOnce(new Error("Network down")).mockResolvedValueOnce(emergencyDetails());
    const { user } = renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the emergency details: Network down");
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("heading", { name: "Emergency details · Giulia Verdi" })).toBeInTheDocument();
    expect(getDetails).toHaveBeenCalledTimes(2);
  });

  it("says the hike was not found on a 404", async () => {
    getDetails.mockRejectedValue(new ApiError(404, "Hike not found"));
    renderPage("999");

    expect(await screen.findByRole("alert")).toHaveTextContent("Hike not found");
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "← Active hikes" })).toHaveAttribute("href", "/employee/hikes");
  });

  it("does not call the API for an id that is not a number", async () => {
    renderPage("abc");

    expect(await screen.findByRole("alert")).toHaveTextContent("Hike not found");
    expect(getDetails).not.toHaveBeenCalled();
  });
});
