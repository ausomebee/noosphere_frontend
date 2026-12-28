import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";

/**
 * FileUploadArea behaviour not pinned by FileUploadArea.test.jsx: how sizes are
 * labelled, what the upload request carries, how a batch where only some files
 * fail is reported to the caller, the retry actually re-uploading, and the
 * error text from a thrown upload reaching the row.
 */

const uploadImage = vi.hoisted(() => vi.fn());
vi.mock("../api/ImageUpload", () => ({ default: { UploadImage: (...a) => uploadImage(...a) } }));

const toast = vi.hoisted(() => ({ showToast: vi.fn() }));
vi.mock("../Helper/ShowToast", () => ({ showToast: (...a) => toast.showToast(...a) }));

import FileUploadArea from "../Components/FileUpload/FileUploadArea";
import authReducer from "../ReduxStore/features/authentication";

const makeStore = () =>
  configureStore({
    reducer: { auth: authReducer },
    preloadedState: {
      auth: {
        isAuthenticated: true,
        loading: false,
        error: null,
        user: { id: "u1" },
        accessToken: "at",
        refreshToken: "rt",
      },
    },
  });

const sized = (name, bytes) => {
  const f = new File(["x"], name, { type: "application/pdf" });
  Object.defineProperty(f, "size", { value: bytes });
  return f;
};

const renderArea = (props = {}) =>
  render(
    <Provider store={makeStore()}>
      <FileUploadArea {...props} />
    </Provider>
  );

const input = () => document.body.querySelector('input[type="file"]');
const choose = (files) => fireEvent.change(input(), { target: { files } });
const names = () =>
  Array.from(document.body.querySelectorAll(".file-name")).map((n) => n.textContent);

const ok = (filename) => ({ success: true, data: [{ url: `https://cdn/${filename}`, filename }] });

beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = "";
  uploadImage.mockImplementation(async ({ formData }) => ok(formData.get("images").name));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("labelling sizes", () => {
  it("uses bytes, kilobytes and megabytes as the size grows", async () => {
    renderArea();
    choose([sized("a.pdf", 500), sized("b.pdf", 2048), sized("c.pdf", 1.5 * 1024 * 1024)]);
    await waitFor(() => expect(uploadImage).toHaveBeenCalledTimes(3));
    expect(names()).toEqual(["a.pdf • 500 B", "b.pdf • 2 KB", "c.pdf • 1.5 MB"]);
  });

  it("marks files handed in from before as already uploaded, with no retry", () => {
    renderArea({ initialFiles: [{ id: "e1", filename: "old.pdf", url: "https://cdn/old.pdf" }] });
    expect(names()).toEqual(["old.pdf • Uploaded"]);
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
    expect(screen.queryByRole("button", { name: "Retry upload" })).toBeNull();
  });
});

describe("the upload request", () => {
  it("sends each file on its own under the 'images' field with the user's tokens", async () => {
    renderArea();
    const f = sized("scan.pdf", 1000);
    choose([f]);
    await waitFor(() => expect(uploadImage).toHaveBeenCalledTimes(1));
    const { formData, accessToken, refreshToken } = uploadImage.mock.calls[0][0];
    expect(formData.getAll("images")).toEqual([f]);
    expect(accessToken).toBe("at");
    expect(refreshToken).toBe("rt");
  });

  it("passes the accepted types through to the chooser", () => {
    renderArea({ accept: ".pdf", multiple: false });
    expect(input()).toHaveAttribute("accept", ".pdf");
    expect(input().multiple).toBe(false);
  });

  it("tells the caller an upload started, but not when every file was too large", async () => {
    const onUploadStart = vi.fn();
    renderArea({ onUploadStart, maxSizeMB: 1 });
    choose([sized("huge.pdf", 5 * 1024 * 1024)]);
    expect(toast.showToast).toHaveBeenCalledWith("huge.pdf is too large", "error");
    expect(onUploadStart).not.toHaveBeenCalled();
    expect(uploadImage).not.toHaveBeenCalled();

    choose([sized("small.pdf", 100)]);
    await waitFor(() => expect(uploadImage).toHaveBeenCalledTimes(1));
    expect(onUploadStart).toHaveBeenCalledTimes(1);
  });

  it("uploads the files that fit and skips only the oversized one", async () => {
    const onUploadComplete = vi.fn();
    renderArea({ onUploadComplete, maxSizeMB: 1 });
    choose([sized("big.pdf", 2 * 1024 * 1024), sized("ok.pdf", 100)]);
    await waitFor(() => expect(onUploadComplete).toHaveBeenCalled());
    expect(onUploadComplete).toHaveBeenCalledWith([
      { filename: "ok.pdf", url: "https://cdn/ok.pdf" },
    ]);
    expect(names()).toEqual(["ok.pdf • 100 B"]);
  });
});

describe("a batch where only some files fail", () => {
  it("reports the error once and hands back only the files that made it", async () => {
    const onUploadComplete = vi.fn();
    const onUploadError = vi.fn();
    uploadImage
      .mockResolvedValueOnce(ok("one.pdf"))
      .mockResolvedValueOnce({ success: false })
      .mockResolvedValueOnce(ok("three.pdf"));
    renderArea({ onUploadComplete, onUploadError });
    choose([sized("one.pdf", 10), sized("two.pdf", 10), sized("three.pdf", 10)]);
    await waitFor(() => expect(onUploadComplete).toHaveBeenCalled());
    expect(onUploadError).toHaveBeenCalledTimes(1);
    expect(onUploadComplete).toHaveBeenCalledWith([
      { filename: "one.pdf", url: "https://cdn/one.pdf" },
      { filename: "three.pdf", url: "https://cdn/three.pdf" },
    ]);
    expect(toast.showToast).toHaveBeenCalledWith("Failed to upload two.pdf", "error");
    expect(screen.getAllByRole("button", { name: "Retry upload" })).toHaveLength(1);
  });

  it("does not report an error when every file uploads", async () => {
    const onUploadError = vi.fn();
    const onUploadComplete = vi.fn();
    renderArea({ onUploadError, onUploadComplete });
    choose([sized("a.pdf", 10)]);
    await waitFor(() => expect(onUploadComplete).toHaveBeenCalled());
    expect(onUploadError).not.toHaveBeenCalled();
  });

  it("shows the thrown error's own message on the failed row", async () => {
    uploadImage.mockRejectedValueOnce(new Error("File exceeds server quota"));
    renderArea();
    choose([sized("a.pdf", 10)]);
    expect(await screen.findByText("File exceeds server quota")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});

describe("retrying a failed file", () => {
  it("re-uploads the same file and replaces the failed row with a finished one", async () => {
    const onUploadComplete = vi.fn();
    uploadImage.mockResolvedValueOnce({ success: false });
    renderArea({ onUploadComplete });
    const f = sized("retry.pdf", 10);
    choose([f]);
    const retry = await screen.findByRole("button", { name: "Retry upload" });

    fireEvent.click(retry);
    await waitFor(() => expect(uploadImage).toHaveBeenCalledTimes(2));
    expect(uploadImage.mock.calls[1][0].formData.get("images")).toBe(f);
    await waitFor(() =>
      expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100")
    );
    expect(document.body.querySelectorAll(".file-item")).toHaveLength(1);
    expect(screen.queryByText("Upload failed")).toBeNull();
    expect(onUploadComplete).toHaveBeenLastCalledWith([
      { filename: "retry.pdf", url: "https://cdn/retry.pdf" },
    ]);
  });
});
