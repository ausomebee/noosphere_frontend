import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, renderHook } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import usePageTitle from "../hooks/usePageTitle";
import NotFound from "../Components/NotFound";
import ErrorFallback from "../Components/ErrorFallback";

describe("usePageTitle", () => {
  it("sets a branded title and restores the previous one on unmount", () => {
    document.title = "Before";
    const { unmount } = renderHook(() => usePageTitle("Documents"));
    expect(document.title).toBe("Documents | Noosphere");
    unmount();
    expect(document.title).toBe("Before");
  });

  it("falls back to the bare brand when no title is given", () => {
    renderHook(() => usePageTitle(""));
    expect(document.title).toBe("Noosphere");
  });

  it("updates when the title changes", () => {
    const { rerender } = renderHook(({ t }) => usePageTitle(t), { initialProps: { t: "A" } });
    expect(document.title).toBe("A | Noosphere");
    rerender({ t: "B" });
    expect(document.title).toBe("B | Noosphere");
  });
});

describe("NotFound", () => {
  it("explains the page is missing and Go Home navigates to /", () => {
    render(
      <MemoryRouter initialEntries={["/nope"]}>
        <Routes>
          <Route path="/" element={<div>Home page</div>} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: "404" })).toBeInTheDocument();
    expect(screen.getByText("Page not found")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Go Home" }));
    expect(screen.getByText("Home page")).toBeInTheDocument();
  });
});

describe("ErrorFallback", () => {
  it("shows the default message and no retry button without onRetry", () => {
    render(<ErrorFallback />);
    expect(screen.getByText("Something went wrong. Please try again.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /try again/i })).not.toBeInTheDocument();
  });

  it("shows a custom message and calls onRetry when Try Again is clicked", () => {
    const onRetry = vi.fn();
    render(<ErrorFallback message="Could not load documents" onRetry={onRetry} />);
    expect(screen.getByText("Could not load documents")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
