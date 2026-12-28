import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import ConfirmModal from "../Components/Modal/ConfirmModal";

const setup = (props = {}) => {
  const onClose = vi.fn();
  const onConfirm = vi.fn(() => Promise.resolve());
  render(
    <ConfirmModal
      isOpen
      onClose={onClose}
      onConfirm={onConfirm}
      title="Delete file?"
      message="This cannot be undone."
      {...props}
    />,
  );
  return { onClose, onConfirm, ...props };
};

describe("ConfirmModal", () => {
  it("renders nothing when closed", () => {
    render(<ConfirmModal isOpen={false} onClose={() => {}} onConfirm={() => {}} title="X" />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows the title, message, custom label and Cancel", () => {
    setup({ confirmLabel: "Delete" });
    expect(screen.getByText("Delete file?")).toBeInTheDocument();
    expect(screen.getByText("This cannot be undone.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it("defaults the confirm button label to Confirm", () => {
    setup();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeInTheDocument();
  });

  it("Cancel closes without confirming", () => {
    const { onClose, onConfirm } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("closes after onConfirm resolves", async () => {
    const { onClose, onConfirm } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("stays open when onConfirm rejects", async () => {
    const onConfirm = vi.fn(() => Promise.reject(new Error("Server said no")));
    const { onClose } = setup({ onConfirm });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalled());
    // let the rejection settle
    await new Promise((r) => setTimeout(r, 20));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("blocks a second confirm while the first is in flight", async () => {
    let resolve;
    const onConfirm = vi.fn(() => new Promise((r) => { resolve = r; }));
    const { onClose } = setup({ onConfirm });
    const btn = screen.getByRole("button", { name: "Confirm" });
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    resolve();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });
});
