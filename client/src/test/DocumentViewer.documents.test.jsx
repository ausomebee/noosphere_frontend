import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";

/**
 * The document viewer overlay and the provider that drives it, wired together
 * with the real auth reducer (state.auth) so the tokens reaching the API are the
 * signed-in user's. Covers what DocumentViewer.test.jsx and
 * useDocumentViewer.test.jsx leave out: the "resolving" state while a signed
 * link is fetched, dismissing the overlay, which download route the header
 * button takes, and the provider handing the *resolved* link to the download.
 */

const images = vi.hoisted(() => ({
  GetPresignedUrl: vi.fn(),
  GetFileBlob: vi.fn(),
}));
vi.mock("../api/imagesApi", () => ({ default: images }));

const toast = vi.hoisted(() => ({ showToast: vi.fn() }));
vi.mock("../Helper/ShowToast", () => ({ showToast: (...a) => toast.showToast(...a) }));

vi.mock("../Components/FileUpload/DocxPreview", () => ({
  default: ({ fileUrl }) => <div data-testid="docx-preview" data-url={fileUrl} />,
}));

import DocumentViewer from "../Components/FileUpload/DocumentViewer";
import useDocumentViewer, { DocumentViewerProvider } from "../hooks/useDocumentViewer";
import authReducer from "../ReduxStore/features/authentication";
import { DOCUMENT_UNAVAILABLE } from "../Helper/documentAccess";

const UNSIGNED =
  "https://s3.us-west-1.amazonaws.com/ausomebee-objects-storage/folder/intake%20form.pdf";
const SIGNED =
  "https://s3.us-west-1.amazonaws.com/ausomebee-objects-storage/folder/intake%20form.pdf?X-Amz-Signature=sig";

const makeStore = () =>
  configureStore({
    reducer: { auth: authReducer },
    preloadedState: {
      auth: {
        isAuthenticated: true,
        loading: false,
        error: null,
        accessToken: "at-live",
        refreshToken: "rt-live",
        user: { id: "u1", tenantLinks: [{ id: "tc1", clientId: "c1", tenantId: "t1" }] },
      },
    },
  });

beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = "";
  URL.createObjectURL = vi.fn(() => "blob:x");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  global.fetch = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
  delete global.fetch;
});

describe("the overlay itself", () => {
  it("shows only a loader while the signed link is being fetched", () => {
    const { container } = render(
      <DocumentViewer fileUrl="" fileName="Intake" resolving onClose={vi.fn()} />
    );
    expect(screen.getByText("Intake")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Loading document...");
    expect(container.querySelector(".doc-viewer-body")).toHaveAttribute("aria-busy", "true");
    expect(container.querySelector("iframe")).toBeNull();
    expect(screen.queryByText("This file type cannot be previewed.")).toBeNull();
    // An unsigned link must not be judged while it is about to be replaced.
    expect(screen.queryByText(DOCUMENT_UNAVAILABLE)).toBeNull();
  });

  it("closes when the backdrop is clicked, but not when the document is", () => {
    const onClose = vi.fn();
    render(<DocumentViewer fileUrl="a.txt" fileName="A" onClose={onClose} />);
    fireEvent.click(screen.getByText("This file type cannot be previewed."));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("dialog"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("reads the extension before the query string, ignoring case", () => {
    const { container } = render(
      <DocumentViewer
        fileUrl="https://files.example.com/Report.PDF?token=abc.def"
        fileName="Report"
        onClose={vi.fn()}
      />
    );
    expect(container.querySelector("iframe")).toHaveAttribute(
      "src",
      "https://files.example.com/Report.PDF?token=abc.def"
    );
  });

  it("drops the loader once the pdf frame loads", () => {
    const { container } = render(
      <DocumentViewer fileUrl="https://x.test/a.pdf" fileName="A" onClose={vi.fn()} />
    );
    expect(screen.getByRole("status")).toBeInTheDocument();
    fireEvent.load(container.querySelector("iframe"));
    expect(screen.queryByRole("status")).toBeNull();
    expect(container.querySelector(".doc-viewer-body")).toHaveAttribute("aria-busy", "false");
  });

  it("drops the loader when an image fails to load rather than spinning forever", () => {
    render(<DocumentViewer fileUrl="https://x.test/p.webp" onClose={vi.fn()} />);
    const img = screen.getByAltText("Document preview");
    fireEvent.error(img);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("uses the handler it was given for the header download", () => {
    const onDownload = vi.fn();
    render(
      <DocumentViewer fileUrl="https://x.test/a.pdf" fileName="A" onDownload={onDownload} onClose={vi.fn()} />
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Download file" })[0]);
    expect(onDownload).toHaveBeenCalledTimes(1);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("explains an unsigned link from the header download too, without fetching", async () => {
    render(<DocumentViewer fileUrl={UNSIGNED} fileName="Intake" onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Download file" }));
    await waitFor(() =>
      expect(toast.showToast).toHaveBeenCalledWith(DOCUMENT_UNAVAILABLE, "error")
    );
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

const Opener = ({ url, name = "Intake form" }) => {
  const { openDocument } = useDocumentViewer();
  return <button onClick={() => openDocument(url, name)}>open</button>;
};

const renderWithProvider = (url, name) =>
  render(
    <Provider store={makeStore()}>
      <DocumentViewerProvider>
        <Opener url={url} name={name} />
      </DocumentViewerProvider>
    </Provider>
  );

describe("the provider and the viewer together", () => {
  it("signs a stored link with the signed-in user's tokens and the decoded key", async () => {
    images.GetPresignedUrl.mockResolvedValue(SIGNED);
    const { container } = renderWithProvider(UNSIGNED);
    fireEvent.click(screen.getByText("open"));
    await waitFor(() => expect(container.querySelector("iframe")).toHaveAttribute("src", SIGNED));
    expect(images.GetPresignedUrl).toHaveBeenCalledWith({
      key: "folder/intake form.pdf",
      accessToken: "at-live",
      refreshToken: "rt-live",
    });
  });

  it("holds the loader and no preview while the signature is pending", async () => {
    let release;
    images.GetPresignedUrl.mockReturnValue(new Promise((r) => (release = r)));
    const { container } = renderWithProvider(UNSIGNED);
    fireEvent.click(screen.getByText("open"));
    expect(await screen.findByRole("status")).toBeInTheDocument();
    expect(container.querySelector("iframe")).toBeNull();
    expect(screen.queryByText(DOCUMENT_UNAVAILABLE)).toBeNull();
    await act(async () => release(SIGNED));
    expect(container.querySelector("iframe")).toHaveAttribute("src", SIGNED);
  });

  it("explains itself when signing fails, instead of a blank frame", async () => {
    images.GetPresignedUrl.mockRejectedValue(new Error("403"));
    renderWithProvider(UNSIGNED);
    fireEvent.click(screen.getByText("open"));
    expect(await screen.findByText(DOCUMENT_UNAVAILABLE)).toBeInTheDocument();
  });

  it("downloads a stored file through the API by key, with the user's tokens", async () => {
    images.GetPresignedUrl.mockResolvedValue(SIGNED);
    images.GetFileBlob.mockResolvedValue(new Blob(["pdf"]));
    const { container } = renderWithProvider(UNSIGNED, "Intake form.pdf");
    fireEvent.click(screen.getByText("open"));
    await waitFor(() => expect(container.querySelector("iframe")).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Download file" }));
    await waitFor(() =>
      expect(images.GetFileBlob).toHaveBeenCalledWith({
        key: "folder/intake form.pdf",
        accessToken: "at-live",
        refreshToken: "rt-live",
      })
    );
    expect(URL.createObjectURL).toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
    expect(toast.showToast).not.toHaveBeenCalled();
  });

  it("reports the API's refusal of a download instead of throwing", async () => {
    images.GetPresignedUrl.mockResolvedValue(SIGNED);
    images.GetFileBlob.mockRejectedValue(new Error("You do not have access to this file"));
    const { container } = renderWithProvider(UNSIGNED);
    fireEvent.click(screen.getByText("open"));
    await waitFor(() => expect(container.querySelector("iframe")).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Download file" }));
    await waitFor(() =>
      expect(toast.showToast).toHaveBeenCalledWith("You do not have access to this file", "error")
    );
  });

  it("closes from the backdrop and can be reopened", async () => {
    renderWithProvider("https://x.test/one.txt", "One");
    fireEvent.click(screen.getByText("open"));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("dialog"));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByText("open"));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(images.GetPresignedUrl).not.toHaveBeenCalled();
  });
});
