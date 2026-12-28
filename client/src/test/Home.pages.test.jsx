import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";

const apiMock = vi.hoisted(() => ({
  GetClientSessionOverview: vi.fn(),
  GetClientSessionChart: vi.fn(),
  GetAllAuthorizationServiceCodes: vi.fn(),
  GetClientUpcomingAppointments: vi.fn(),
  GetClientAwaitingApprovals: vi.fn(),
  GetClientCompletedAppointments: vi.fn(),
  GetClientCancelAppointments: vi.fn(),
  GetClientRescheduledAppointments: vi.fn(),
  GetAppointmentById: vi.fn(),
  ApproveSession: vi.fn(),
}));
vi.mock("../api/homeApis", () => ({ default: apiMock }));

vi.mock("../layouts/ClientLayout", () => ({
  default: ({ children }) => <div data-testid="layout">{children}</div>,
}));

// The four modals are covered by their own suites; here they are reduced to
// probes that report whether they are open and expose their callbacks. The
// factories are hoisted above this file's own bindings, so the shared record
// has to be hoisted with them.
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
vi.mock("../Components/Modal/UpcomingDashboardModal/AppointmentDetailsModal", () =>
  stubModal("details")
);
vi.mock("../Components/Modal/UpcomingDashboardModal/RescheduleModal", () =>
  stubModal("reschedule")
);
vi.mock("../Components/Modal/UpcomingDashboardModal/ReviewSessionModal", () =>
  stubModal("feedback")
);
vi.mock("../Components/Modal/SuccessModal", () => stubModal("success"));

const { routerRef, navigate } = vi.hoisted(() => ({
  routerRef: { state: null },
  navigate: vi.fn(),
}));
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return {
    ...actual,
    useNavigate: () => navigate,
    useLocation: () => ({ pathname: "/", state: routerRef.state }),
  };
});

import Home from "../Pages/Home/Home";
import authReducer from "../ReduxStore/features/authentication";

/**
 * (Setup mirrors Home.test.jsx.) The client dashboard's loading and failure
 * states, which Home.test.jsx does not reach: the single page loader while the
 * three summary requests are pending, the dashboard appearing once any one of
 * them settles, the error panel's retry, a failed appointments tab staying
 * local to the table, and the ids the summary requests are made with.
 */

const ok = (data) => ({ data: { data } });

const upcoming = (over = {}) => ({
  id: "a1",
  date: "2026-03-01",
  startTime: "09:00",
  endTime: "10:00",
  session: { name: "ABA Therapy" },
  clinicians: [{ fullName: "Dr Ada Bell" }],
  appointmentServices: [
    { serviceCode: { code: "97153", description: "Adaptive behaviour treatment by protocol" } },
  ],
  ...over,
});

const awaiting = (over = {}) => ({
  id: "s1",
  startTime: "2026-02-01T09:00:00.000Z",
  clientApprovalStatus: "PENDING",
  supervisorApprovalStatus: "APPROVED",
  appointment: { session: { name: "ABA Therapy" }, clinicians: [{ fullName: "Dr Ada Bell" }] },
  ...over,
});

const completed = (over = {}) => ({
  id: "c1",
  date: "2026-01-05T09:00:00.000Z",
  sessionTypeName: "ABA Therapy",
  clinician: "Dr Ada Bell",
  totalHours: 1.5,
  ...over,
});

const reschedule = (over = {}) => ({
  id: "r1",
  appointmentId: "a1",
  date: "2026-04-01",
  startTime: "11:00",
  endTime: "12:00",
  appointment: {
    id: "a1",
    date: "2026-03-01",
    startTime: "09:00",
    endTime: "10:00",
    session: { name: "ABA Therapy" },
    clinicians: [{ fullName: "Dr Ada Bell" }],
    appointmentServices: [{ serviceCode: { code: "97153", description: "Treatment" } }],
  },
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

const renderHome = async () => {
  const view = render(
    <Provider store={makeStore()}>
      <MemoryRouter>
        <Home />
      </MemoryRouter>
    </Provider>
  );
  await waitFor(() => expect(apiMock.GetClientUpcomingAppointments).toHaveBeenCalled());
  return view;
};

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  document.body.innerHTML = "";
  Object.keys(modalProps).forEach((k) => delete modalProps[k]);
  routerRef.state = null;
  Element.prototype.scrollIntoView = vi.fn();

  apiMock.GetClientSessionOverview.mockResolvedValue(
    ok({ avgSession: 3665, completedSession: 4, awaitingApproval: 2 })
  );
  apiMock.GetClientSessionChart.mockResolvedValue(
    ok([{ period: "Jan", session_count: 3 }])
  );
  apiMock.GetAllAuthorizationServiceCodes.mockResolvedValue(
    ok([
      {
        serviceCodeId: "sc1",
        code: "97153",
        description: "Treatment",
        totalUnits: 100,
        totalUsed: 40,
        totalRemaining: 60,
      },
    ])
  );
  apiMock.GetClientUpcomingAppointments.mockResolvedValue(ok([upcoming()]));
  apiMock.GetClientAwaitingApprovals.mockResolvedValue(ok([awaiting()]));
  apiMock.GetClientCompletedAppointments.mockResolvedValue(ok([completed()]));
  apiMock.GetClientCancelAppointments.mockResolvedValue(ok([upcoming({ id: "x1" })]));
  apiMock.GetClientRescheduledAppointments.mockResolvedValue(ok([reschedule()]));
  apiMock.GetAppointmentById.mockResolvedValue(ok(upcoming({ session: { name: "Fetched" } })));
  apiMock.ApproveSession.mockResolvedValue({});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe("dashboard loading and failure states", () => {
  it("shows a single page loader while overview, chart and authorizations all load", async () => {
    const overview = deferred();
    const chart = deferred();
    const auth = deferred();
    apiMock.GetClientSessionOverview.mockReturnValue(overview.promise);
    apiMock.GetClientSessionChart.mockReturnValue(chart.promise);
    apiMock.GetAllAuthorizationServiceCodes.mockReturnValue(auth.promise);

    render(
      <Provider store={makeStore()}>
        <MemoryRouter>
          <Home />
        </MemoryRouter>
      </Provider>
    );

    await waitFor(() => expect(screen.getByRole("status")).toBeInTheDocument());
    expect(screen.queryByText("My Appointments")).toBeNull();

    await act(async () => {
      chart.resolve(ok([{ period: "Jan", session_count: 3 }]));
      auth.resolve(ok([]));
      overview.resolve(ok({ avgSession: 0, completedSession: 0, awaitingApproval: 0 }));
    });
    await waitFor(() => expect(screen.getByText("My Appointments")).toBeInTheDocument());
  });

  it("renders the dashboard as soon as one of the three requests has settled", async () => {
    apiMock.GetClientSessionOverview.mockReturnValue(new Promise(() => {}));
    apiMock.GetAllAuthorizationServiceCodes.mockReturnValue(new Promise(() => {}));
    await renderHome();
    await waitFor(() => expect(screen.getByText("My Appointments")).toBeInTheDocument());
  });

  it("offers a Try Again button on the error panel that reloads the page", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    apiMock.GetClientSessionOverview.mockRejectedValue(new Error("Overview service down"));
    const reload = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...original, reload },
    });
    try {
      await renderHome();
      await waitFor(() =>
        expect(
          screen.getByText("Something went wrong loading your dashboard. Please try again.")
        ).toBeInTheDocument()
      );
      fireEvent.click(screen.getByRole("button", { name: /Try Again/ }));
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: original });
    }
  });

  it("keeps the table usable when only an appointments tab fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    apiMock.GetClientUpcomingAppointments.mockRejectedValue(new Error("tab down"));
    await renderHome();
    await waitFor(() => expect(screen.getByText("No appointments")).toBeInTheDocument());
    expect(
      screen.queryByText("Something went wrong loading your dashboard. Please try again.")
    ).toBeNull();
    expect(screen.getByText("My Appointments")).toBeInTheDocument();
  });

  it("requests the chart for the signed-in client grouped by month by default", async () => {
    await renderHome();
    await waitFor(() => expect(apiMock.GetClientSessionChart).toHaveBeenCalled());
    expect(apiMock.GetClientSessionChart).toHaveBeenCalledWith(
      expect.objectContaining({ clientId: "cl1", groupBy: "month", accessToken: "at" })
    );
    expect(apiMock.GetAllAuthorizationServiceCodes).toHaveBeenCalledWith(
      expect.objectContaining({ tenantClientId: "tc1" })
    );
  });
});
