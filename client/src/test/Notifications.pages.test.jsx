import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";

/**
 * Notifications feed: pending and recovery states the existing suite does not
 * reach -- the first-load spinner, the quiet (spinner-free) reload after a
 * socket reconnect, the lock on every action button while an appointment is
 * being looked up, partial failures in "Mark all as read", and the pager
 * staying in range when the feed shrinks.
 */

const messageApiMock = vi.hoisted(() => ({
  GetNotifications: vi.fn(),
  MarkNotificationRead: vi.fn(),
}));
vi.mock("../api/messageApi", () => ({ default: messageApiMock }));

const homeApiMock = vi.hoisted(() => ({ GetAppointmentById: vi.fn() }));
vi.mock("../api/homeApis", () => ({ default: homeApiMock }));

const socket = vi.hoisted(() => ({ push: null, reads: [], reconnect: [], unsubscribed: 0 }));
vi.mock("../api/socketService", () => ({
  onReconnect: (fn) => {
    socket.reconnect.push(fn);
    return () => {
      socket.reconnect = socket.reconnect.filter((f) => f !== fn);
    };
  },
  onNotification: (cb) => {
    socket.push = cb;
    return () => {
      socket.push = null;
      socket.unsubscribed += 1;
    };
  },
  emitNotificationRead: (id) => socket.reads.push(id),
}));

vi.mock("../layouts/ClientLayout", () => ({
  default: ({ children }) => <div data-testid="layout">{children}</div>,
}));

vi.mock("../Components/Modal/UpcomingDashboardModal/AppointmentDetailsModal", () => ({
  default: (props) => (props.isOpen ? <div data-testid="details-open" /> : null),
}));

const navigate = vi.hoisted(() => vi.fn());
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return { ...actual, useNavigate: () => navigate };
});

import Notifications from "../Pages/Notification/Notifications";
import authReducer from "../ReduxStore/features/authentication";

const ago = (ms) => new Date(Date.now() - ms).toISOString();

const notification = (over = {}) => ({
  id: "n1",
  title: "Upcoming appointment",
  content: "Your session starts at 9am.",
  type: "APPOINTMENT_SCHEDULED",
  entityType: "APPOINTMENT",
  entityId: "a1",
  isRead: false,
  createdAt: ago(5 * 60 * 1000),
  ...over,
});

const many = (n, over = {}) =>
  Array.from({ length: n }, (_, i) =>
    notification({ id: `n${i}`, title: `Item ${i}`, createdAt: ago(i * 60 * 1000), ...over })
  );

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
      <MemoryRouter>
        <Notifications />
      </MemoryRouter>
    </Provider>
  );

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const actionButtons = () => Array.from(document.querySelectorAll(".notification-action"));
const titles = () =>
  Array.from(document.querySelectorAll(".notification-title")).map((n) => n.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = "";
  socket.push = null;
  socket.reads.length = 0;
  socket.reconnect = [];
  socket.unsubscribed = 0;
  messageApiMock.GetNotifications.mockResolvedValue({ data: { data: [notification()] } });
  messageApiMock.MarkNotificationRead.mockResolvedValue({});
  homeApiMock.GetAppointmentById.mockResolvedValue({ data: { data: { id: "a1" } } });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("loading", () => {
  it("shows a spinner, not the empty message, until the first load settles", async () => {
    const pending = deferred();
    messageApiMock.GetNotifications.mockReturnValue(pending.promise);
    renderPage();

    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByText("No notifications")).toBeNull();

    await act(async () => {
      pending.resolve({ data: { data: [notification()] } });
    });
    await waitFor(() => expect(screen.getByText("Upcoming appointment")).toBeInTheDocument());
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("asks for the CLIENT feed of the signed-in user", async () => {
    renderPage();
    await waitFor(() => expect(messageApiMock.GetNotifications).toHaveBeenCalled());
    expect(messageApiMock.GetNotifications).toHaveBeenCalledWith({
      userId: "u1",
      userType: "CLIENT",
      accessToken: "at",
      refreshToken: "rt",
    });
  });

  it("drops the spinner and shows the empty message when the first load fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    messageApiMock.GetNotifications.mockRejectedValue(new Error("offline"));
    renderPage();
    await waitFor(() => expect(screen.getByText("No notifications")).toBeInTheDocument());
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("reloads quietly after a reconnect, keeping the current cards on screen", async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText("Upcoming appointment")).toBeInTheDocument());

    const pending = deferred();
    messageApiMock.GetNotifications.mockReturnValue(pending.promise);
    await act(async () => socket.reconnect.forEach((fn) => fn()));

    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("Upcoming appointment")).toBeInTheDocument();

    await act(async () => {
      pending.resolve({ data: { data: [notification(), notification({ id: "n9", title: "Missed" })] } });
    });
    await waitFor(() => expect(screen.getByText("Missed")).toBeInTheDocument());
  });

  it("keeps the current cards when the quiet reload fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    renderPage();
    await waitFor(() => expect(screen.getByText("Upcoming appointment")).toBeInTheDocument());

    messageApiMock.GetNotifications.mockRejectedValue(new Error("still offline"));
    await act(async () => socket.reconnect.forEach((fn) => fn()));

    await waitFor(() => expect(messageApiMock.GetNotifications).toHaveBeenCalledTimes(2));
    expect(screen.getByText("Upcoming appointment")).toBeInTheDocument();
    expect(screen.queryByText("No notifications")).toBeNull();
  });

  it("stops listening to the socket when the page is left", async () => {
    const view = renderPage();
    await waitFor(() => expect(socket.push).toBeTypeOf("function"));
    view.unmount();
    expect(socket.push).toBeNull();
    expect(socket.unsubscribed).toBe(1);
    expect(socket.reconnect).toHaveLength(0);
  });
});

describe("opening an appointment from a notification", () => {
  it("locks every action button while the appointment is being looked up", async () => {
    const lookup = deferred();
    homeApiMock.GetAppointmentById.mockReturnValue(lookup.promise);
    messageApiMock.GetNotifications.mockResolvedValue({
      data: { data: [notification(), notification({ id: "n2", title: "Other", entityId: "a2" })] },
    });
    renderPage();
    await waitFor(() => expect(actionButtons()).toHaveLength(2));

    await act(async () => {
      fireEvent.click(actionButtons()[0]);
    });
    actionButtons().forEach((b) => expect(b).toBeDisabled());

    // A second click while locked does nothing.
    fireEvent.click(actionButtons()[1]);
    expect(homeApiMock.GetAppointmentById).toHaveBeenCalledTimes(1);

    await act(async () => {
      lookup.resolve({ data: { data: { id: "a1" } } });
    });
    await waitFor(() => expect(screen.getByTestId("details-open")).toBeInTheDocument());
    actionButtons().forEach((b) => expect(b).toBeEnabled());
  });

  it("looks up the appointment named by the notification's entity id", async () => {
    renderPage();
    await waitFor(() => expect(actionButtons()).toHaveLength(1));
    await act(async () => {
      fireEvent.click(actionButtons()[0]);
    });
    expect(homeApiMock.GetAppointmentById).toHaveBeenCalledWith({
      id: "a1",
      accessToken: "at",
      refreshToken: "rt",
    });
    expect(navigate).not.toHaveBeenCalled();
  });

  it("unlocks the buttons again when the lookup fails and routes instead", async () => {
    homeApiMock.GetAppointmentById.mockRejectedValue(new Error("gone"));
    renderPage();
    await waitFor(() => expect(actionButtons()).toHaveLength(1));
    await act(async () => {
      fireEvent.click(actionButtons()[0]);
    });
    await waitFor(() => expect(actionButtons()[0]).toBeEnabled());
    expect(screen.queryByTestId("details-open")).toBeNull();
    expect(navigate).toHaveBeenCalledWith(
      "/dashboard",
      expect.objectContaining({ state: expect.objectContaining({ focusTab: "upcoming" }) })
    );
  });
});

describe("mark all as read", () => {
  it("hides the button straight away, before the server answers", async () => {
    const mark = deferred();
    messageApiMock.MarkNotificationRead.mockReturnValue(mark.promise);
    renderPage();
    await waitFor(() => expect(screen.getByText("Mark all as read")).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByText("Mark all as read"));
    });
    expect(screen.queryByText("Mark all as read")).toBeNull();
    expect(document.querySelector(".notification-card--unread")).toBeNull();

    await act(async () => {
      mark.resolve({});
    });
  });

  it("still marks the rest and reloads when one of the reads fails", async () => {
    messageApiMock.GetNotifications.mockResolvedValue({ data: { data: many(3) } });
    messageApiMock.MarkNotificationRead.mockImplementation(({ id }) =>
      id === "n1" ? Promise.reject(new Error("conflict")) : Promise.resolve({})
    );
    renderPage();
    await waitFor(() => expect(screen.getByText("Mark all as read")).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByText("Mark all as read"));
    });

    expect(messageApiMock.MarkNotificationRead).toHaveBeenCalledTimes(3);
    expect(socket.reads.sort()).toEqual(["n0", "n1", "n2"]);
    await waitFor(() => expect(messageApiMock.GetNotifications).toHaveBeenCalledTimes(2));
  });

  it("brings the button back when a new unread notification is pushed", async () => {
    messageApiMock.GetNotifications.mockResolvedValue({
      data: { data: [notification({ isRead: true })] },
    });
    renderPage();
    await waitFor(() => expect(screen.getByText("Upcoming appointment")).toBeInTheDocument());
    expect(screen.queryByText("Mark all as read")).toBeNull();

    await act(async () => {
      socket.push({ id: "n2", title: "Fresh", isRead: false, createdAt: new Date().toISOString() });
    });
    expect(screen.getByText("Mark all as read")).toBeInTheDocument();
    expect(titles()[0]).toBe("Fresh");
  });
});

describe("paging when the feed changes", () => {
  it("moves back into range when a reload leaves fewer pages than the one shown", async () => {
    messageApiMock.GetNotifications.mockResolvedValue({ data: { data: many(15) } });
    renderPage();
    await waitFor(() => expect(screen.getByText("Page 1 of 2")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
    expect(titles()).toEqual(["Item 10", "Item 11", "Item 12", "Item 13", "Item 14"]);

    messageApiMock.GetNotifications.mockResolvedValue({ data: { data: many(4) } });
    await act(async () => socket.reconnect.forEach((fn) => fn()));

    await waitFor(() => expect(titles()).toEqual(["Item 0", "Item 1", "Item 2", "Item 3"]));
    expect(document.querySelector(".notif-pagination")).toBeNull();
  });

  it("puts a live push on the first page, pushing the oldest item to page two", async () => {
    messageApiMock.GetNotifications.mockResolvedValue({ data: { data: many(10) } });
    renderPage();
    await waitFor(() => expect(titles()).toHaveLength(10));
    expect(document.querySelector(".notif-pagination")).toBeNull();

    await act(async () => {
      socket.push({ id: "live", title: "Live one", isRead: false, createdAt: new Date().toISOString() });
    });

    expect(titles()[0]).toBe("Live one");
    expect(titles()).not.toContain("Item 9");
    expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
  });
});
