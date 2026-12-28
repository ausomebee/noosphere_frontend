import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";

/**
 * Profile page: the in-between states the existing Profile suite does not
 * reach -- what the client sees while a request is still running (overlays,
 * spinners, disabled buttons that stop double submits), how the password
 * dialog resets between openings, and which backend messages reach the user.
 *
 * Only the HTTP modules and the toast are stood in; the notification hook and
 * panel are the real ones.
 */

const uploadImage = vi.hoisted(() => vi.fn());
vi.mock("../api/ImageUpload", () => ({ default: { UploadImage: uploadImage } }));

const profileApi = vi.hoisted(() => ({
  GetClientDetails: vi.fn(),
  UploadProfileImage: vi.fn(),
  UpdateClientDetails: vi.fn(),
  UpdatePassword: vi.fn(),
  GetNotificationSettings: vi.fn(),
  CreateNotificationSettings: vi.fn(),
  UpdateNotificationSettings: vi.fn(),
}));
vi.mock("../api/profileAndSettingsApi", () => ({ default: profileApi }));

const showToast = vi.hoisted(() => vi.fn());
vi.mock("../Helper/ShowToast", async () => {
  const actual = await vi.importActual("../Helper/ShowToast");
  return { ...actual, showToast: (...a) => showToast(...a) };
});

vi.mock("../layouts/ClientLayout", () => ({
  default: ({ children }) => <div data-testid="layout">{children}</div>,
}));

import Profile from "../Pages/Profile/Profile";
import authReducer from "../ReduxStore/features/authentication";

const client = (over = {}) => ({
  id: "cl1",
  firstName: "Ada",
  lastName: "Bell",
  email: "ada@example.com",
  avatarUrl: "",
  ...over,
});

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

const renderPage = async () => {
  render(
    <Provider store={makeStore()}>
      <Profile />
    </Provider>
  );
  await waitFor(() => expect(screen.getByText("My Profile")).toBeInTheDocument());
};

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const field = (label) => screen.getByText(label).closest("div").querySelector("input");
const fileInput = () => document.body.querySelector('input[type="file"]');
const changeBtn = () => document.body.querySelector(".change-image-btn");
const avatar = () => document.body.querySelector(".profile-picture img");
const png = () => new File(["x"], "face.png", { type: "image/png" });
const saveButton = () => screen.getByRole("button", { name: /Save Changes/ });
const pageCancel = () => screen.getAllByRole("button", { name: "Cancel" })[0];

const loaded = async () => {
  await renderPage();
  await waitFor(() => expect(field("First Name").value).toBe("Ada"));
};

beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = "";
  profileApi.GetClientDetails.mockResolvedValue({ data: { data: { client: client() } } });
  profileApi.UploadProfileImage.mockResolvedValue({});
  profileApi.UpdateClientDetails.mockResolvedValue({});
  profileApi.UpdatePassword.mockResolvedValue({});
  profileApi.GetNotificationSettings.mockResolvedValue({ data: { data: { id: "ns1" } } });
  profileApi.UpdateNotificationSettings.mockResolvedValue({});
  uploadImage.mockResolvedValue({ success: true, data: [{ url: "https://cdn/face.png" }] });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("while the profile is loading", () => {
  it("locks the name fields and the password Change button until details arrive", async () => {
    const pending = deferred();
    profileApi.GetClientDetails.mockReturnValue(pending.promise);
    await renderPage();

    await waitFor(() => expect(field("First Name")).toBeDisabled());
    expect(field("Last Name")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Change" })).toBeDisabled();

    await act(async () => {
      pending.resolve({ data: { data: { client: client() } } });
    });
    await waitFor(() => expect(field("First Name")).toBeEnabled());
    expect(field("First Name").value).toBe("Ada");
    expect(screen.getByRole("button", { name: "Change" })).toBeEnabled();
  });

  it("unlocks the form even when the details request fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    profileApi.GetClientDetails.mockRejectedValue(new Error("boom"));
    await renderPage();
    await waitFor(() => expect(field("First Name")).toBeEnabled());
    expect(field("First Name").value).toBe("");
  });

  it("shows the loaded email in a read-only field", async () => {
    await loaded();
    expect(field("Email address").value).toBe("ada@example.com");
    expect(field("Email address")).toBeDisabled();
  });
});

describe("uploading a new picture", () => {
  it("shows an Uploading overlay and a spinner on the button while the upload runs", async () => {
    const upload = deferred();
    uploadImage.mockReturnValue(upload.promise);
    await loaded();

    await act(async () => {
      fireEvent.change(fileInput(), { target: { files: [png()] } });
    });

    expect(screen.getByText("Uploading...")).toBeInTheDocument();
    expect(changeBtn()).toBeDisabled();
    expect(changeBtn()).not.toHaveTextContent("Change Picture");
    expect(changeBtn().querySelector("svg.spinner")).not.toBeNull();

    await act(async () => {
      upload.resolve({ success: true, data: [{ url: "https://cdn/face.png" }] });
    });
    await waitFor(() => expect(screen.queryByText("Uploading...")).toBeNull());
    expect(changeBtn()).toBeEnabled();
    expect(changeBtn()).toHaveTextContent("Change Picture");
  });

  it("shows the uploaded image once it is saved", async () => {
    // The reload after saving returns the stored url too.
    profileApi.GetClientDetails.mockResolvedValueOnce({ data: { data: { client: client() } } })
      .mockResolvedValue({ data: { data: { client: client({ avatarUrl: "https://cdn/face.png" }) } } });
    await loaded();
    await act(async () => {
      fireEvent.change(fileInput(), { target: { files: [png()] } });
    });
    await waitFor(() => expect(avatar().getAttribute("src")).toBe("https://cdn/face.png"));
  });

  it("surfaces the upload service's own error text", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    uploadImage.mockResolvedValue({ success: false, error: "File type not allowed by storage" });
    await loaded();
    await act(async () => {
      fireEvent.change(fileInput(), { target: { files: [png()] } });
    });
    expect(showToast).toHaveBeenCalledWith("File type not allowed by storage", "error");
    expect(profileApi.UploadProfileImage).not.toHaveBeenCalled();
    expect(changeBtn()).toBeEnabled();
  });

  it("surfaces the backend's message when saving the avatar url fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    profileApi.UploadProfileImage.mockRejectedValue(new Error("Client record is archived"));
    await loaded();
    await act(async () => {
      fireEvent.change(fileInput(), { target: { files: [png()] } });
    });
    expect(showToast).toHaveBeenCalledWith("Client record is archived", "error");
    expect(showToast).not.toHaveBeenCalledWith("Profile image updated successfully", "success");
  });

  it("rejects a non-image without contacting the upload service", async () => {
    await loaded();
    await act(async () => {
      fireEvent.change(fileInput(), {
        target: { files: [new File(["%PDF"], "doc.pdf", { type: "application/pdf" })] },
      });
    });
    expect(showToast).toHaveBeenCalledWith(
      "Please upload a valid image file (JPEG, PNG, GIF)",
      "error"
    );
    expect(uploadImage).not.toHaveBeenCalled();
    expect(screen.queryByText("Uploading...")).toBeNull();
  });
});

describe("saving the profile", () => {
  it("disables Save and Cancel while the save is in flight, then re-enables them", async () => {
    const save = deferred();
    profileApi.UpdateClientDetails.mockReturnValue(save.promise);
    await loaded();
    const save1 = saveButton();

    await act(async () => {
      fireEvent.click(save1);
    });
    // A busy button swaps its label for a spinner and announces "Loading".
    expect(save1).toBeDisabled();
    expect(save1).toHaveAttribute("aria-label", "Loading");
    expect(pageCancel()).toBeDisabled();

    await act(async () => {
      save.resolve({});
    });
    await waitFor(() => expect(save1).toBeEnabled());
    expect(save1).toHaveAttribute("aria-label", "Save Changes");
    expect(pageCancel()).toBeEnabled();
  });

  it("does not send a second update when Save is clicked twice quickly", async () => {
    const save = deferred();
    profileApi.UpdateClientDetails.mockReturnValue(save.promise);
    await loaded();
    const save1 = saveButton();

    await act(async () => {
      fireEvent.click(save1);
    });
    await act(async () => {
      fireEvent.click(save1);
    });
    expect(profileApi.UpdateClientDetails).toHaveBeenCalledTimes(1);

    await act(async () => {
      save.resolve({});
    });
  });

  it("refuses a blank last name as well as a blank first name", async () => {
    await loaded();
    fireEvent.change(field("Last Name"), { target: { value: "" } });
    await act(async () => {
      fireEvent.click(saveButton());
    });
    expect(showToast).toHaveBeenCalledWith("First name and last name are required", "error");
    expect(profileApi.UpdateClientDetails).not.toHaveBeenCalled();
  });

  it("trims both names before sending", async () => {
    await loaded();
    fireEvent.change(field("First Name"), { target: { value: "  Adaeze " } });
    fireEvent.change(field("Last Name"), { target: { value: " Okafor  " } });
    await act(async () => {
      fireEvent.click(saveButton());
    });
    expect(profileApi.UpdateClientDetails).toHaveBeenCalledWith(
      expect.objectContaining({ firstName: "Adaeze", lastName: "Okafor" })
    );
  });

  it("puts the stored names back after Cancel", async () => {
    await loaded();
    fireEvent.change(field("First Name"), { target: { value: "Changed" } });
    expect(field("First Name").value).toBe("Changed");

    await act(async () => {
      fireEvent.click(pageCancel());
    });
    await waitFor(() => expect(field("First Name").value).toBe("Ada"));
    expect(profileApi.UpdateClientDetails).not.toHaveBeenCalled();
  });
});

describe("the change-password dialog", () => {
  const open = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeInTheDocument());
  };
  const fill = (current, next, confirm) => {
    fireEvent.change(screen.getByPlaceholderText("Enter current password"), {
      target: { value: current },
    });
    fireEvent.change(screen.getByPlaceholderText("Enter new password"), {
      target: { value: next },
    });
    fireEvent.change(screen.getByPlaceholderText("Confirm new password"), {
      target: { value: confirm },
    });
  };
  const submit = () =>
    fireEvent.click(
      screen.getAllByRole("button").find((b) => b.textContent.includes("Change Password"))
    );
  const dialogCancel = () => screen.getAllByRole("button", { name: "Cancel" }).at(-1);

  it("is announced as a modal dialog", async () => {
    await loaded();
    await open();
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-modal", "true");
  });

  it("clears the previous attempt's fields and error when reopened", async () => {
    await loaded();
    await open();
    fill("Old1234!", "short", "short");
    await act(async () => {
      submit();
    });
    expect(screen.getByText(/Password must have/)).toBeInTheDocument();

    fireEvent.click(dialogCancel());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await open();

    expect(screen.queryByText(/Password must have/)).toBeNull();
    expect(screen.getByPlaceholderText("Enter current password").value).toBe("");
    expect(screen.getByPlaceholderText("Enter new password").value).toBe("");
    expect(screen.getByPlaceholderText("Confirm new password").value).toBe("");
  });

  it("locks its Cancel button while the change is being sent", async () => {
    const pending = deferred();
    profileApi.UpdatePassword.mockReturnValue(pending.promise);
    await loaded();
    await open();
    fill("Old1234!", "NewPass1!", "NewPass1!");

    await act(async () => {
      submit();
    });
    expect(dialogCancel()).toBeDisabled();

    await act(async () => {
      pending.resolve({});
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("clears an earlier validation error once a valid attempt is sent", async () => {
    const pending = deferred();
    profileApi.UpdatePassword.mockReturnValue(pending.promise);
    await loaded();
    await open();
    fill("Old1234!", "NewPass1!", "NewPass2!");
    await act(async () => {
      submit();
    });
    expect(screen.getByText("New passwords do not match")).toBeInTheDocument();

    fill("Old1234!", "NewPass1!", "NewPass1!");
    await act(async () => {
      submit();
    });
    expect(screen.queryByText("New passwords do not match")).toBeNull();

    await act(async () => {
      pending.resolve({});
    });
  });
});
