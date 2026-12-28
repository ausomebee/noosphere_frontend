import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act, within } from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";

/**
 * MyDocuments behaviour not pinned by MyDocuments.test.jsx: each section's own
 * loader while its fetch is outstanding, names trimmed before they reach the
 * backend, the fallback link keys actually being opened, a multi-file upload
 * stopping at the first refusal, folderId only for an in-folder upload, and
 * opening a folder from the keyboard.
 */

const apiMock = vi.hoisted(() => ({
  GetAllFolders: vi.fn(),
  GetRecentFiles: vi.fn(),
  GetAllFiles: vi.fn(),
  CreateNewFolder: vi.fn(),
  UpdateFolderName: vi.fn(),
  CreateNewFile: vi.fn(),
}));
vi.mock("../api/documentsAndFormsApis", () => ({ default: apiMock }));

const toast = vi.hoisted(() => ({ showToast: vi.fn() }));
vi.mock("../Helper/ShowToast", () => ({ showToast: (...a) => toast.showToast(...a) }));

const viewer = vi.hoisted(() => ({ openDocument: vi.fn() }));
vi.mock("../hooks/useDocumentViewer", () => ({ default: () => viewer }));

const { modalProps, stubModal } = vi.hoisted(() => {
  const modalProps = {};
  const stubModal = (name) => ({
    default: (props) => {
      modalProps[name] = props;
      return props.isOpen ? <div data-testid={`${name}-open`} /> : null;
    },
  });
  return { modalProps, stubModal };
});
vi.mock("../Components/Modal/DocumentModal/NewFolderModal", () => stubModal("folder"));
vi.mock("../Components/Modal/DocumentModal/NewFileModal", () => stubModal("file"));
vi.mock("../Components/Modal/DocumentModal/FolderFileModal", () => stubModal("folderFiles"));

import MyDocuments from "../Pages/DocumentsAndForms/MyDocuments/MyDocuments";
import authReducer from "../ReduxStore/features/authentication";

const ok = (data) => ({ data: { data } });
const folder = (over = {}) => ({ id: "fo1", name: "Assessments", createdAt: "2026-03-01", folderSize: 2, ...over });
const file = (over = {}) => ({ id: "fi1", name: "Report.pdf", createdAt: "2026-03-01", size: "1 MB", uploadedBy: "Dr Bell", url: "https://cdn/report.pdf", ...over });

const makeStore = () =>
  configureStore({
    reducer: { auth: authReducer },
    preloadedState: {
      auth: {
        isAuthenticated: true,
        loading: false,
        error: null,
        accessToken: "at",
        refreshToken: "rt",
        user: { id: "u1", tenantLinks: [{ id: "tc1", clientId: "cl1", tenantId: "t1" }] },
      },
    },
  });

const renderPage = () =>
  render(
    <Provider store={makeStore()}>
      <MyDocuments />
    </Provider>
  );

const findRecentCard = () =>
  waitFor(() => {
    const card = document.body.querySelector(".recent-card");
    if (!card) throw new Error("no recent card yet");
    return card;
  });

const section = (heading) =>
  screen.getByRole("heading", { name: heading, level: 2 }).closest(".section-wrapper");

beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = "";
  Object.keys(modalProps).forEach((k) => delete modalProps[k]);
  vi.spyOn(console, "error").mockImplementation(() => {});
  apiMock.GetAllFolders.mockResolvedValue(ok([folder()]));
  apiMock.GetRecentFiles.mockResolvedValue(ok([file()]));
  apiMock.GetAllFiles.mockResolvedValue(ok([file()]));
  apiMock.CreateNewFolder.mockResolvedValue(ok(folder({ id: "fo2", name: "Billing" })));
  apiMock.UpdateFolderName.mockResolvedValue({});
  apiMock.CreateNewFile.mockResolvedValue({});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("loading", () => {
  it("shows a loader in each section until its own fetch settles", async () => {
    let releaseFiles;
    apiMock.GetAllFiles.mockReturnValue(new Promise((r) => (releaseFiles = r)));
    renderPage();
    await waitFor(() => expect(within(section("Folders")).getByText("Assessments")).toBeInTheDocument());
    expect(within(section("Recent")).queryByRole("status")).toBeNull();
    expect(within(section("All files")).getByRole("status")).toHaveTextContent("Loading...");

    await act(async () => releaseFiles(ok([file({ name: "Late.pdf" })])));
    expect(within(section("All files")).queryByRole("status")).toBeNull();
    expect(within(section("All files")).getByText("Late.pdf")).toBeInTheDocument();
  });

  it("retrying reloads every section, not only the one that failed", async () => {
    apiMock.GetAllFolders.mockRejectedValueOnce(new Error("offline"));
    renderPage();
    fireEvent.click(await screen.findByText("Try Again"));
    await waitFor(() => expect(within(section("Folders")).getByText("Assessments")).toBeInTheDocument());
    expect(apiMock.GetAllFolders).toHaveBeenCalledTimes(2);
    expect(apiMock.GetRecentFiles).toHaveBeenCalledTimes(2);
    expect(apiMock.GetAllFiles).toHaveBeenCalledTimes(2);
  });
});

describe("names sent to the backend", () => {
  it("trims a new folder's name before creating it, and adds the result to the grid", async () => {
    renderPage();
    await screen.findByText("Assessments");
    fireEvent.click(screen.getByText("New"));
    fireEvent.click(screen.getByText("New Folder"));
    await act(async () => modalProps.folder.onCreate({ name: "  Billing  " }));
    expect(apiMock.CreateNewFolder).toHaveBeenCalledWith({
      clientTenantId: "tc1",
      folderName: "Billing",
      accessToken: "at",
      refreshToken: "rt",
    });
    expect(within(section("Folders")).getByText("Billing")).toBeInTheDocument();
  });

  it("trims a folder's new name before renaming it, and shows the trimmed name", async () => {
    renderPage();
    await screen.findByText("Assessments");
    fireEvent.click(screen.getByRole("button", { name: "Rename folder" }));
    expect(modalProps.folder.folderId).toBe("fo1");
    await act(async () => modalProps.folder.onRename("fo1", "  Intake  "));
    expect(apiMock.UpdateFolderName).toHaveBeenCalledWith({
      folderId: "fo1",
      name: "Intake",
      accessToken: "at",
      refreshToken: "rt",
    });
    expect(within(section("Folders")).getByText("Intake")).toBeInTheDocument();
    expect(toast.showToast).toHaveBeenCalledWith("Folder renamed successfully", "success");
  });

  it("keeps the old name on screen when the rename is refused", async () => {
    apiMock.UpdateFolderName.mockRejectedValue(new Error("Duplicate"));
    renderPage();
    await screen.findByText("Assessments");
    fireEvent.click(screen.getByRole("button", { name: "Rename folder" }));
    await act(async () => modalProps.folder.onRename("fo1", "Other"));
    expect(within(section("Folders")).getByText("Assessments")).toBeInTheDocument();
    expect(screen.queryByText("Other")).toBeNull();
    expect(toast.showToast).toHaveBeenCalledWith("Failed to rename folder", "error");
  });
});

describe("links stored under the older keys", () => {
  it.each([
    ["fileUrl", "https://cdn/a.pdf"],
    ["downloadUrl", "https://cdn/b.pdf"],
    ["previewUrl", "https://cdn/c.pdf"],
  ])("opens a recent file whose link is under %s", async (key, link) => {
    apiMock.GetRecentFiles.mockResolvedValue(ok([file({ url: undefined, [key]: link, name: "Old.pdf" })]));
    renderPage();
    const card = await findRecentCard();
    fireEvent.click(card);
    expect(viewer.openDocument).toHaveBeenCalledWith(link, "Old.pdf");
  });

  it("prefers url over the older keys when a file carries several", async () => {
    apiMock.GetAllFiles.mockResolvedValue(
      ok([file({ url: "https://cdn/new.pdf", fileUrl: "https://cdn/old.pdf", name: "Both.pdf" })])
    );
    renderPage();
    fireEvent.click(await within(await waitFor(() => section("All files"))).findByText("Both.pdf"));
    expect(viewer.openDocument).toHaveBeenCalledWith("https://cdn/new.pdf", "Both.pdf");
  });

  it("treats a link that is only whitespace as no link", async () => {
    apiMock.GetRecentFiles.mockResolvedValue(ok([file({ url: "   " })]));
    renderPage();
    const card = await findRecentCard();
    fireEvent.click(card);
    expect(viewer.openDocument).not.toHaveBeenCalled();
    expect(toast.showToast).toHaveBeenCalledWith("No file link available", "warning");
  });
});

describe("uploading several files", () => {
  const payload = (name, folderId) => ({ name, url: `https://cdn/${name}`, size: "1 KB", fileType: "pdf", folderId });

  it("sends folderId only for a file going into a folder", async () => {
    renderPage();
    await screen.findByText("Assessments");
    await act(async () => modalProps.file.onCreate([payload("a.pdf"), payload("b.pdf", "fo1")]));
    expect(apiMock.CreateNewFile.mock.calls[0][0]).toMatchObject({ name: "a.pdf", folderId: null, clientTenantId: "tc1" });
    expect(apiMock.CreateNewFile.mock.calls[1][0]).toMatchObject({ name: "b.pdf", folderId: "fo1" });
    expect(toast.showToast).toHaveBeenCalledWith("File(s) uploaded successfully", "success");
  });

  it("stops at the first refused file and does not reload the lists", async () => {
    apiMock.CreateNewFile.mockRejectedValueOnce(new Error("quota"));
    renderPage();
    await screen.findByText("Assessments");
    expect(apiMock.GetAllFiles).toHaveBeenCalledTimes(1);
    await act(async () => modalProps.file.onCreate([payload("a.pdf"), payload("b.pdf")]));
    expect(apiMock.CreateNewFile).toHaveBeenCalledTimes(1);
    expect(toast.showToast).toHaveBeenCalledWith("Failed to upload file", "error");
    expect(toast.showToast).not.toHaveBeenCalledWith("File(s) uploaded successfully", "success");
    expect(apiMock.GetAllFiles).toHaveBeenCalledTimes(1);
  });
});

describe("opening a folder from the keyboard", () => {
  it.each([["Enter"], [" "]])("opens the folder's files on %j", async (key) => {
    renderPage();
    await screen.findByText("Assessments");
    fireEvent.keyDown(document.body.querySelector(".folder-card"), { key });
    expect(screen.getByTestId("folderFiles-open")).toBeInTheDocument();
    expect(modalProps.folderFiles.folder).toMatchObject({ id: "fo1", name: "Assessments" });
    expect(modalProps.folderFiles.accessToken).toBe("at");
  });

  it("renaming does not also open the folder", async () => {
    renderPage();
    await screen.findByText("Assessments");
    fireEvent.click(screen.getByRole("button", { name: "Rename folder" }));
    expect(screen.queryByTestId("folderFiles-open")).toBeNull();
    expect(modalProps.folder.isRenameMode).toBe(true);
    expect(modalProps.folder.initialName).toBe("Assessments");
  });
});
