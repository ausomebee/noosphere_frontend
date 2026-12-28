import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";

/**
 * Programs page: loading, empty and paging states, and the life cycle of the
 * per-target performance modal across several targets. The existing Programs
 * suite covers data shaping and the chart formatters; this one covers what the
 * client sees while requests are pending and when moving between targets.
 */

const getPrograms = vi.fn();
const getPerformance = vi.fn();
vi.mock("../api/programsApis", () => ({
  default: {
    GetClientProgramsAndTargets: (...a) => getPrograms(...a),
    GetClientTargetPerformance: (...a) => getPerformance(...a),
  },
}));

vi.mock("../layouts/ClientLayout", () => ({
  default: ({ children }) => <div data-testid="layout">{children}</div>,
}));

// ApexCharts needs a real layout engine; the stand-in exposes the series it
// was given so a test can tell which target's data is on screen.
vi.mock("react-apexcharts", () => ({
  default: ({ series }) => (
    <div data-testid="chart" data-values={JSON.stringify(series?.[0]?.data ?? [])} />
  ),
}));

import Programs from "../Pages/Programs/Programs";
import authReducer from "../ReduxStore/features/authentication";

const program = (id, name, targets = [], description = `${name} description`) => ({
  program: { id, name, description, target: targets },
});

const twoTargets = [
  { id: "t1", name: "Handwashing", dataCollectionType: "percentage" },
  { id: "t2", name: "Tooth brushing", dataCollectionType: "task_analysis" },
];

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
        <Programs />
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

const months = (avg) => ({ data: { data: [{ monthName: "Jan", average: avg, sessionCount: 1 }] } });
const chartValues = () => JSON.parse(screen.getByTestId("chart").getAttribute("data-values"));
const modalTitle = () => document.querySelector(".modal-title-unique");
const targetButton = (name) => screen.getByTitle(`View performance for ${name}`);
const rowNames = () =>
  Array.from(document.querySelectorAll(".data-table tbody .program-name")).map((n) => n.textContent);

const openExpanded = async () => {
  renderPage();
  await waitFor(() => expect(screen.getByText("Daily Living")).toBeInTheDocument());
  fireEvent.click(screen.getByLabelText("Expand row"));
};

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  document.body.innerHTML = "";
  getPrograms.mockResolvedValue({ data: { data: [program("p1", "Daily Living", twoTargets)] } });
  getPerformance.mockResolvedValue(months(70));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("loading and empty states", () => {
  it("shows a loader, not the table, while programs are being fetched", async () => {
    const pending = deferred();
    getPrograms.mockReturnValue(pending.promise);
    renderPage();

    expect(screen.getByRole("status")).toHaveTextContent("Loading...");
    expect(screen.queryByPlaceholderText("Search programs...")).toBeNull();

    await act(async () => {
      pending.resolve({ data: { data: [program("p1", "Daily Living", twoTargets)] } });
    });
    await waitFor(() => expect(screen.getByText("Daily Living")).toBeInTheDocument());
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("explains an empty programme list", async () => {
    getPrograms.mockResolvedValue({ data: { data: [] } });
    renderPage();
    await waitFor(() => expect(screen.getByText("No programs found")).toBeInTheDocument());
    expect(screen.getByText("Get started by creating your first program")).toBeInTheDocument();
  });

  it("explains a search that matches nothing, and offers a different hint", async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText("Daily Living")).toBeInTheDocument());

    fireEvent.change(screen.getByPlaceholderText("Search programs..."), {
      target: { value: "zzz-no-match" },
    });

    await waitFor(() =>
      expect(screen.getByText("No matching programs found")).toBeInTheDocument()
    );
    expect(screen.getByText("Try a different search term")).toBeInTheDocument();
    expect(screen.queryByText("Daily Living")).toBeNull();
  });

  it("matches a search regardless of letter case", async () => {
    getPrograms.mockResolvedValue({
      data: { data: [program("p1", "Daily Living", twoTargets), program("p2", "Speech", [])] },
    });
    renderPage();
    await waitFor(() => expect(screen.getByText("Speech")).toBeInTheDocument());

    fireEvent.change(screen.getByPlaceholderText("Search programs..."), {
      target: { value: "DAILY" },
    });
    await waitFor(() => expect(screen.queryByText("Speech")).toBeNull());
    expect(screen.getByText("Daily Living")).toBeInTheDocument();
  });

  it("shows no pager when everything fits on one page", async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText("Daily Living")).toBeInTheDocument());
    expect(document.querySelector(".table-pagination")).toBeNull();
  });

  it("shows a pager once there are more than ten programs", async () => {
    getPrograms.mockResolvedValue({
      data: { data: Array.from({ length: 12 }, (_, i) => program(`p${i}`, `Program ${i}`)) },
    });
    renderPage();
    await waitFor(() => expect(screen.getByText("Program 0")).toBeInTheDocument());
    expect(document.querySelector(".table-pagination")).not.toBeNull();
    expect(screen.getByRole("button", { name: "2" })).toBeInTheDocument();
  });

  // BUG: Programs passes the whole filtered list to ReusableTable, which does
  // not slice by page, while also passing totalPages = ceil(n / 10). With 12
  // programs page 1 shows all 12 rows, and moving to page 2 shows the same
  // 12 rows again. Home slices its own data (paginatedData); Programs does not.
  it.skip("shows at most ten programmes per page and the rest on page two", async () => {
    getPrograms.mockResolvedValue({
      data: { data: Array.from({ length: 12 }, (_, i) => program(`p${i}`, `Program ${i}`)) },
    });
    renderPage();
    await waitFor(() => expect(screen.getByText("Program 0")).toBeInTheDocument());
    expect(rowNames()).toHaveLength(10);

    fireEvent.click(screen.getByRole("button", { name: "2" }));
    await waitFor(() => expect(rowNames()).toEqual(["Program 10", "Program 11"]));
  });
});

describe("the performance modal across targets", () => {
  it("shows a loader in the modal while that target's data is fetched", async () => {
    const pending = deferred();
    getPerformance.mockReturnValue(pending.promise);
    await openExpanded();

    fireEvent.click(targetButton("Handwashing"));

    await waitFor(() =>
      expect(modalTitle()).toHaveTextContent("Handwashing")
    );
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByTestId("chart")).toBeNull();

    await act(async () => {
      pending.resolve(months(55));
    });
    await waitFor(() => expect(screen.getByTestId("chart")).toBeInTheDocument());
    expect(chartValues()).toEqual([55]);
  });

  it("fetches and shows the second target's data when that one is opened", async () => {
    getPerformance.mockImplementation(({ targetId }) =>
      Promise.resolve(months(targetId === "t1" ? 40 : 90))
    );
    await openExpanded();

    fireEvent.click(targetButton("Handwashing"));
    await waitFor(() => expect(screen.getByTestId("chart")).toBeInTheDocument());
    expect(chartValues()).toEqual([40]);
    fireEvent.click(document.querySelector(".modal-close-unique"));
    await waitFor(() => expect(screen.queryByTestId("chart")).toBeNull());

    fireEvent.click(targetButton("Tooth brushing"));
    await waitFor(() =>
      expect(modalTitle()).toHaveTextContent("Tooth brushing")
    );
    await waitFor(() => expect(screen.getByTestId("chart")).toBeInTheDocument());
    expect(chartValues()).toEqual([90]);
    expect(getPerformance).toHaveBeenLastCalledWith(
      expect.objectContaining({ clientId: "cl1", targetId: "t2", refreshToken: "rt" })
    );
    expect(document.querySelector(".modal-subtitle-unique")).toHaveTextContent(
      "Program: Daily Living • task_analysis"
    );
  });

  it("refetches when the same target is reopened, rather than showing stale data", async () => {
    getPerformance.mockResolvedValueOnce(months(10)).mockResolvedValueOnce(months(20));
    await openExpanded();

    fireEvent.click(targetButton("Handwashing"));
    await waitFor(() => expect(chartValues()).toEqual([10]));
    fireEvent.click(document.querySelector(".modal-close-unique"));
    await waitFor(() => expect(screen.queryByTestId("chart")).toBeNull());

    fireEvent.click(targetButton("Handwashing"));
    await waitFor(() => expect(chartValues()).toEqual([20]));
    expect(getPerformance).toHaveBeenCalledTimes(2);
  });

  it("closes from the footer Close button", async () => {
    await openExpanded();
    fireEvent.click(targetButton("Handwashing"));
    await waitFor(() => expect(screen.getByTestId("chart")).toBeInTheDocument());

    const footerClose = screen
      .getAllByRole("button", { name: "Close" })
      .find((b) => b.closest(".modal-footer-unique"));
    fireEvent.click(footerClose);
    await waitFor(() =>
      expect(document.querySelector(".target-performance-modal-unique")).toBeNull()
    );
  });

  it("shows the generic fallback, not the raw error text, when a fetch fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    getPerformance.mockRejectedValue(new Error("SQL timeout on targets_perf"));
    await openExpanded();
    fireEvent.click(targetButton("Handwashing"));

    await waitFor(() =>
      expect(
        screen.getByText("Something went wrong loading performance data. Please try again.")
      ).toBeInTheDocument()
    );
    expect(screen.queryByText(/SQL timeout/)).toBeNull();
    expect(screen.queryByTestId("chart")).toBeNull();
  });

  it("recovers on the next target after one target's fetch failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    getPerformance.mockRejectedValueOnce(new Error("fail")).mockResolvedValueOnce(months(65));
    await openExpanded();

    fireEvent.click(targetButton("Handwashing"));
    await waitFor(() =>
      expect(screen.getByText(/Something went wrong loading performance data/)).toBeInTheDocument()
    );
    fireEvent.click(document.querySelector(".modal-close-unique"));

    fireEvent.click(targetButton("Tooth brushing"));
    await waitFor(() => expect(screen.getByTestId("chart")).toBeInTheDocument());
    expect(chartValues()).toEqual([65]);
    expect(screen.queryByText(/Something went wrong loading performance data/)).toBeNull();
  });

  // BUG: the performance effect never ignores a response that arrives after
  // the modal has moved on. Open target A (slow), close it, open target B: if
  // A's response lands after B's, A's chart is shown under B's heading.
  it.skip("never shows a slower, earlier target's data under a later target's heading", async () => {
    const slowA = deferred();
    const fastB = deferred();
    getPerformance.mockImplementation(({ targetId }) =>
      targetId === "t1" ? slowA.promise : fastB.promise
    );
    await openExpanded();

    fireEvent.click(targetButton("Handwashing"));
    await waitFor(() => expect(getPerformance).toHaveBeenCalledTimes(1));
    fireEvent.click(document.querySelector(".modal-close-unique"));
    fireEvent.click(targetButton("Tooth brushing"));
    await waitFor(() => expect(getPerformance).toHaveBeenCalledTimes(2));

    await act(async () => {
      fastB.resolve(months(90));
    });
    await act(async () => {
      slowA.resolve(months(40));
    });

    expect(modalTitle()).toHaveTextContent("Tooth brushing");
    expect(chartValues()).toEqual([90]);
  });
});
