import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import Notice from "../../../src/shared/components/Notice.tsx";
import Spinner from "../../../src/shared/components/Spinner.tsx";

// MH-235: the error, warning and confirmation boxes shared by the pages
describe("Notice", () => {
  it("shows an error as an alert by default", () => {
    render(<Notice>Something went wrong</Notice>);

    const box = screen.getByRole("alert");
    expect(box).toHaveTextContent("Something went wrong");
    expect(box).toHaveClass("bg-red-50", "text-red-700", "text-sm");
    // The icon is decorative
    expect(box.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("shows a confirmation as a status message", () => {
    render(<Notice tone="success">Saved</Notice>);

    expect(screen.getByRole("status")).toHaveClass("bg-green-50", "text-green-800");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not interrupt the screen reader for a warning", () => {
    render(<Notice tone="warning">This day is in the past</Notice>);

    const box = screen.getByText("This day is in the past");
    expect(box).toHaveClass("bg-amber-50", "text-amber-800");
    expect(box).not.toHaveAttribute("role");
  });

  it("lets a warning be announced when it reports a failure", () => {
    render(
      <Notice tone="warning" role="alert">
        Could not load menus
      </Notice>,
    );

    expect(screen.getByRole("alert")).toHaveClass("bg-amber-50");
  });

  it("has a larger size and keeps extra classes", () => {
    render(
      <Notice size="lg" className="flex-wrap">
        <span>Could not load the slots</span>
        <button type="button">Try again</button>
      </Notice>,
    );

    const box = screen.getByRole("alert");
    expect(box).toHaveClass("p-4", "gap-3", "flex-wrap");
    expect(box).not.toHaveClass("text-sm");
    expect(box.querySelector("svg")).toHaveClass("w-6", "h-6");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});

describe("Spinner", () => {
  it("is decorative and has two sizes", () => {
    const { container, rerender } = render(<Spinner />);
    const spinner = container.firstElementChild;
    expect(spinner).toHaveAttribute("aria-hidden", "true");
    expect(spinner).toHaveClass("w-5", "h-5", "animate-spin");

    rerender(<Spinner size="sm" />);
    expect(container.firstElementChild).toHaveClass("w-4", "h-4");
  });
});
