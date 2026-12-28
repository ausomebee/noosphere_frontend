import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";

/**
 * Notification preferences, end to end on the Profile page.
 *
 * The existing NotificationSettings suite only checks the static markup, and
 * the Profile suite stubs both the panel and the hook. Here the real panel and
 * the real useNotificationSettings hook run inside the real Profile page; only
 * the HTTP layer (profileAndSettingsApi) and the toast are stood in, so what is
 * asserted is what the client actually sees and what is actually sent.
 */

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
vi.mock("../api/ImageUpload", () => ({ default: { UploadImage: vi.fn() } }));

const showToast = vi.hoisted(() => vi.fn());
vi.mock("../Helper/ShowToast", async () => {
  const actual = await vi.importActual("../Helper/ShowToast");
  return { ...actual, showToast: (...a) => showToast(...a) };
});

vi.mock("../layouts/ClientLayout", () => ({
  default: ({ children }) => <div data-testid="layout">{children}</div>,
}));

import Profile from "../Pages/Profile/Profile";
import NotificationSettings from "../Components/NotificationSettings/NotificationSettings";
import { notificationItems } from "../Data/notificationConfig";
import authReducer from "../ReduxStore/features/authentication";

const KEYS = notificationItems.map((i) => i.key);
const allOf = (value) => Object.fromEntries(KEYS.map((k) => [k, value]));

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

const switchFor = (label) =>
  screen.getByText(label).closest(".notification-item").querySelector('input[type="checkbox"]');

const LABEL_SCHEDULED = "Notify me when a new appointment has been scheduled";
const LABEL_CANCELLED = "Notify me when an appointment has been cancelled";

const renderProfile = async () => {
  render(
    <Provider store={makeStore()}>
      <Profile />
    </Provider>
  );
  await waitFor(() => expect(screen.getByText(LABEL_SCHEDULED)).toBeInTheDocument());
};

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = "";
  profileApi.GetClientDetails.mockResolvedValue({
    data: { data: { client: { firstName: "Ada", lastName: "Bell", email: "ada@example.com" } } },
  });
  profileApi.GetNotificationSettings.mockResolvedValue({
    data: { data: { id: "ns1", ...allOf(false), appointmentScheduled: true } },
  });
  profileApi.UpdateNotificationSettings.mockResolvedValue({});
  profileApi.CreateNotificationSettings.mockResolvedValue({ data: { data: { id: "ns-new" } } });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("NotificationSettings panel (component)", () => {
  it("renders one switch per configured notification, reflecting each value", () => {
    const values = { ...allOf(false), appointmentScheduled: true, signatureRequested: true };
    render(<NotificationSettings notifications={values} onToggle={vi.fn()} />);

    const boxes = document.querySelectorAll('.profile-notifications-list input[type="checkbox"]');
    expect(boxes).toHaveLength(notificationItems.length);
    expect(switchFor(LABEL_SCHEDULED)).toBeChecked();
    expect(switchFor(LABEL_CANCELLED)).not.toBeChecked();
    expect(
      switchFor("Notify me when my signature is requested for a clinical report")
    ).toBeChecked();
  });

  it("calls onToggle with the key of the switch that was clicked", () => {
    const onToggle = vi.fn();
    render(<NotificationSettings notifications={allOf(false)} onToggle={onToggle} />);

    fireEvent.click(switchFor(LABEL_CANCELLED));
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onToggle).toHaveBeenCalledWith("appointmentCancelled");
  });

  it("disables only the switches whose save is in flight", () => {
    render(
      <NotificationSettings
        notifications={allOf(false)}
        loadingKeys={new Set(["appointmentCancelled"])}
        onToggle={vi.fn()}
      />
    );
    expect(switchFor(LABEL_CANCELLED)).toBeDisabled();
    expect(switchFor(LABEL_SCHEDULED)).toBeEnabled();
  });

  it("enables every switch when no loadingKeys are passed", () => {
    render(<NotificationSettings notifications={allOf(true)} onToggle={vi.fn()} />);
    document
      .querySelectorAll('.profile-notifications-list input[type="checkbox"]')
      .forEach((box) => expect(box).toBeEnabled());
  });

  it("shows the spinner and no switches while loading", () => {
    render(<NotificationSettings notifications={allOf(true)} isLoading onToggle={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading...");
    expect(document.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
  });
});

describe("notification preferences on the Profile page (real hook)", () => {
  it("loads the saved preferences for the signed-in tenant link", async () => {
    await renderProfile();
    expect(profileApi.GetNotificationSettings).toHaveBeenCalledWith(
      expect.objectContaining({ tenantClientId: "tc1", accessToken: "at", refreshToken: "rt" })
    );
    await waitFor(() => expect(switchFor(LABEL_SCHEDULED)).toBeChecked());
    expect(switchFor(LABEL_CANCELLED)).not.toBeChecked();
  });

  it("shows a loader in the panel while preferences are being fetched", async () => {
    const pending = deferred();
    profileApi.GetNotificationSettings.mockReturnValue(pending.promise);
    render(
      <Provider store={makeStore()}>
        <Profile />
      </Provider>
    );
    await waitFor(() => expect(screen.getByRole("status")).toBeInTheDocument());
    expect(screen.queryByText(LABEL_SCHEDULED)).not.toBeInTheDocument();
    // Cancel is held off while preferences are still loading.
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();

    pending.resolve({ data: { data: { id: "ns1", ...allOf(false) } } });
    await waitFor(() => expect(screen.getByText(LABEL_SCHEDULED)).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
  });

  it("saves a toggle against the existing record with every current value", async () => {
    await renderProfile();
    await waitFor(() => expect(switchFor(LABEL_SCHEDULED)).toBeChecked());

    fireEvent.click(switchFor(LABEL_CANCELLED));

    await waitFor(() => expect(profileApi.UpdateNotificationSettings).toHaveBeenCalledTimes(1));
    expect(profileApi.UpdateNotificationSettings).toHaveBeenCalledWith({
      id: "ns1",
      ...allOf(false),
      appointmentScheduled: true,
      appointmentCancelled: true,
      accessToken: "at",
      refreshToken: "rt",
    });
    expect(switchFor(LABEL_CANCELLED)).toBeChecked();
    expect(profileApi.CreateNotificationSettings).not.toHaveBeenCalled();
  });

  it("flips the switch optimistically and locks it until the save settles", async () => {
    const save = deferred();
    profileApi.UpdateNotificationSettings.mockReturnValue(save.promise);
    await renderProfile();

    fireEvent.click(switchFor(LABEL_CANCELLED));
    await waitFor(() => expect(switchFor(LABEL_CANCELLED)).toBeDisabled());
    expect(switchFor(LABEL_CANCELLED)).toBeChecked();
    expect(switchFor(LABEL_SCHEDULED)).toBeEnabled();

    save.resolve({});
    await waitFor(() => expect(switchFor(LABEL_CANCELLED)).toBeEnabled());
    expect(switchFor(LABEL_CANCELLED)).toBeChecked();
  });

  it("reverts the switch and shows the backend's message when the save fails", async () => {
    profileApi.UpdateNotificationSettings.mockRejectedValue(
      new Error("Notification settings are locked by your provider")
    );
    await renderProfile();
    await waitFor(() => expect(switchFor(LABEL_SCHEDULED)).toBeChecked());

    fireEvent.click(switchFor(LABEL_SCHEDULED));

    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith(
        "Notification settings are locked by your provider",
        "error"
      )
    );
    await waitFor(() => expect(switchFor(LABEL_SCHEDULED)).toBeChecked());
    expect(switchFor(LABEL_SCHEDULED)).toBeEnabled();
  });

  it("falls back to its own wording when the save fails with a generic network error", async () => {
    profileApi.UpdateNotificationSettings.mockRejectedValue(new Error("Network Error"));
    await renderProfile();

    fireEvent.click(switchFor(LABEL_CANCELLED));

    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith("Failed to update notification settings", "error")
    );
    await waitFor(() => expect(switchFor(LABEL_CANCELLED)).not.toBeChecked());
  });

  it("sends the latest values for two quick toggles so neither overwrites the other", async () => {
    await renderProfile();
    await waitFor(() => expect(switchFor(LABEL_SCHEDULED)).toBeChecked());

    fireEvent.click(switchFor(LABEL_CANCELLED));
    fireEvent.click(
      switchFor("Notify me when a document has been requested from me")
    );

    await waitFor(() => expect(profileApi.UpdateNotificationSettings).toHaveBeenCalledTimes(2));
    const last = profileApi.UpdateNotificationSettings.mock.calls[1][0];
    expect(last.appointmentCancelled).toBe(true);
    expect(last.documentRequested).toBe(true);
    expect(last.appointmentScheduled).toBe(true);
  });

  it("creates an all-on default record when the backend says none exists", async () => {
    profileApi.GetNotificationSettings.mockRejectedValueOnce(
      new Error("Notification settings not found")
    ).mockResolvedValue({ data: { data: { id: "ns-new", ...allOf(true) } } });

    await renderProfile();

    await waitFor(() => expect(profileApi.CreateNotificationSettings).toHaveBeenCalledTimes(1));
    expect(profileApi.CreateNotificationSettings).toHaveBeenCalledWith(
      expect.objectContaining({ tenantClientId: "tc1", ...allOf(true) })
    );
    // It reloads afterwards so the panel reflects the stored record.
    await waitFor(() => expect(profileApi.GetNotificationSettings).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(switchFor(LABEL_CANCELLED)).toBeChecked());
  });

  it("tells the client when creating the default record fails", async () => {
    profileApi.GetNotificationSettings.mockRejectedValue(new Error("404"));
    profileApi.CreateNotificationSettings.mockRejectedValue(
      new Error("Client is not linked to this tenant")
    );

    await renderProfile();

    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith("Client is not linked to this tenant", "error")
    );
  });

  it("does not create a record when loading fails for another reason", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    profileApi.GetNotificationSettings.mockRejectedValue(new Error("Server unavailable"));

    await renderProfile();

    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(profileApi.CreateNotificationSettings).not.toHaveBeenCalled();
    // The panel still renders, with everything off.
    KEYS.forEach((_, i) => {
      const box = document.querySelectorAll('.profile-notifications-list input[type="checkbox"]')[i];
      expect(box).not.toBeChecked();
    });
  });

  it("Cancel reloads the saved preferences and confirms the discard", async () => {
    await renderProfile();
    await waitFor(() => expect(profileApi.GetNotificationSettings).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(profileApi.GetNotificationSettings).toHaveBeenCalledTimes(2));
    expect(profileApi.GetClientDetails).toHaveBeenCalledTimes(2);
    expect(showToast).toHaveBeenCalledWith("Changes discarded", "info");
  });
});
