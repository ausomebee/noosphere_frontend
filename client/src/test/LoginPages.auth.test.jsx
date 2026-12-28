import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import axios from "axios";

vi.mock("axios");
vi.mock("../Helper/fingerprint", () => ({ getFingerprint: () => "fp-login" }));

const showToast = vi.hoisted(() => vi.fn());
vi.mock("../Helper/ShowToast", async (importOriginal) => ({
  apiErrorMessage: (await importOriginal()).apiErrorMessage,
  showToast: (...a) => showToast(...a),
}));

const navigate = vi.hoisted(() => vi.fn());
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return { ...actual, useNavigate: () => navigate };
});

import ClientLogin from "../Pages/Authentication/Login/ClientLogin";
import InitialLogin from "../Pages/Authentication/NewClientLogin/IntialLogin";
import AuthLayout from "../Pages/Authentication/AuthLayout";
import authReducer from "../ReduxStore/features/authentication";

/**
 * Sign-in pages driven end to end: the page, the real ClientLogin thunk, the
 * real auth slice and the real authApis module, with only axios stubbed. This
 * proves what the backend says on a failed login reaches the user unchanged,
 * and that the redux session ends up in the right shape either way.
 */

const type = (placeholder, value) =>
  fireEvent.input(screen.getByPlaceholderText(placeholder), { target: { value } });

const click = (name) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });

const makeStore = (preloadedState) =>
  configureStore({
    reducer: { auth: authReducer },
    ...(preloadedState ? { preloadedState } : {}),
  });

const renderWith = (ui, store = makeStore()) => ({
  store,
  ...render(
    <Provider store={store}>
      <MemoryRouter>{ui}</MemoryRouter>
    </Provider>
  ),
});

const loginBody = {
  data: {
    id: "u1",
    firstName: "Ada",
    accessToken: "access-1",
    refreshToken: "refresh-1",
    tenantLinks: [{ id: "tc1", clientId: "c1", tenantId: "t1" }],
  },
};

const httpError = (status, data) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    response: { status, data },
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ClientLogin page against the real API module", () => {
  const fill = (email = "ada@example.com", password = "StrongPass1!") => {
    type("Enter email", email);
    type("Password", password);
  };

  it("posts the credentials to /client/login with the fingerprint header and a timeout", async () => {
    axios.post.mockResolvedValue({ data: loginBody });
    renderWith(<ClientLogin />);
    fill();
    await click("Continue");

    expect(axios.post).toHaveBeenCalledTimes(1);
    const [url, body, config] = axios.post.mock.calls[0];
    expect(url).toMatch(/\/client\/login$/);
    expect(body).toEqual({ email: "ada@example.com", password: "StrongPass1!" });
    expect(config.headers).toEqual({ "x-fingerprint": "fp-login" });
    expect(config.timeout).toBe(20000);
  });

  it("stores the session tokens and user on success and goes to the dashboard", async () => {
    axios.post.mockResolvedValue({ data: loginBody });
    const { store } = renderWith(<ClientLogin />);
    fill();
    await click("Continue");

    const auth = store.getState().auth;
    expect(auth.isAuthenticated).toBe(true);
    expect(auth.accessToken).toBe("access-1");
    expect(auth.refreshToken).toBe("refresh-1");
    expect(auth.user.firstName).toBe("Ada");
    expect(auth.loading).toBe(false);
    expect(navigate).toHaveBeenCalledWith("/dashboard");
  });

  it("shows the backend's 401 message verbatim and records it as the slice error", async () => {
    axios.post.mockRejectedValue(httpError(401, { message: "Invalid email or password" }));
    const { store } = renderWith(<ClientLogin />);
    fill();
    await click("Continue");

    expect(showToast).toHaveBeenCalledWith("Invalid email or password", "error");
    expect(showToast).not.toHaveBeenCalledWith("Login successful", "success");
    expect(navigate).not.toHaveBeenCalled();
    expect(store.getState().auth.error).toBe("Invalid email or password");
    expect(store.getState().auth.isAuthenticated).toBe(false);
  });

  it("falls back to 'Login failed' when a 500 response carries no message", async () => {
    axios.post.mockRejectedValue(httpError(500, {}));
    renderWith(<ClientLogin />);
    fill();
    await click("Continue");
    expect(showToast).toHaveBeenCalledWith("Login failed", "error");
  });

  it("does not show axios's generic 'Request failed with status code' text", async () => {
    axios.post.mockRejectedValue(httpError(502, "<html>Bad gateway</html>"));
    renderWith(<ClientLogin />);
    fill();
    await click("Continue");
    const messages = showToast.mock.calls.map(([m]) => m);
    expect(messages.join(" ")).not.toMatch(/Request failed with status code/);
    expect(showToast).toHaveBeenCalledWith("Login failed", "error");
  });

  it("clears a previous session when a new login attempt is refused", async () => {
    axios.post.mockRejectedValue(httpError(403, { message: "Account disabled" }));
    const store = makeStore({
      auth: {
        isAuthenticated: true,
        user: { id: "old" },
        accessToken: "old-at",
        refreshToken: "old-rt",
        loading: false,
        error: null,
      },
    });
    renderWith(<ClientLogin />, store);
    fill();
    await click("Continue");

    const auth = store.getState().auth;
    expect(auth.isAuthenticated).toBe(false);
    expect(auth.user).toBeNull();
    expect(auth.accessToken).toBeNull();
    expect(auth.refreshToken).toBeNull();
    expect(showToast).toHaveBeenCalledWith("Account disabled", "error");
  });

  it("ignores a second click while the first sign-in is still in flight", async () => {
    let settle;
    axios.post.mockReturnValue(new Promise((r) => (settle = r)));
    renderWith(<ClientLogin />);
    fill();
    await click("Continue");
    const busy = screen.getByRole("button", { name: "Loading" });
    await act(async () => {
      fireEvent.click(busy);
    });
    expect(axios.post).toHaveBeenCalledTimes(1);
    await act(async () => settle({ data: loginBody }));
  });

  it("summarises both missing fields in one toast", async () => {
    renderWith(<ClientLogin />);
    await click("Continue");
    expect(showToast).toHaveBeenCalledWith(
      "2 fields need attention: Email is required",
      "error"
    );
    expect(axios.post).not.toHaveBeenCalled();
  });

  it("shows the inline error under the email field once it is left empty", async () => {
    renderWith(<ClientLogin />);
    fireEvent.blur(screen.getByPlaceholderText("Enter email"));
    expect(await screen.findByText("Email is required")).toBeInTheDocument();
  });

  it("shows the inline short-password error after leaving the password field", async () => {
    renderWith(<ClientLogin />);
    type("Password", "abc");
    fireEvent.blur(screen.getByPlaceholderText("Password"));
    expect(
      await screen.findByText("Password must be at least 8 characters")
    ).toBeInTheDocument();
  });

  it("lets the user reveal and hide the password they typed", async () => {
    renderWith(<ClientLogin />);
    const input = screen.getByPlaceholderText("Password");
    expect(input).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(input).toHaveAttribute("type", "text");
    fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect(input).toHaveAttribute("type", "password");
  });
});

describe("InitialLogin page against the real API module", () => {
  const fill = () => {
    type("Please Enter your email", "new@example.com");
    type("Enter your Password", "TempPass1!");
  };

  it("stores the temporary session so the forced reset can use its token", async () => {
    axios.post.mockResolvedValue({ data: loginBody });
    const { store } = renderWith(<InitialLogin />);
    fill();
    await click("Continue");

    expect(store.getState().auth.accessToken).toBe("access-1");
    expect(store.getState().auth.user.tenantLinks[0].id).toBe("tc1");
    expect(navigate).toHaveBeenCalledWith("/intialResetPassword");
  });

  it("shows the backend's refusal message and does not move on", async () => {
    axios.post.mockRejectedValue(httpError(401, { message: "Temporary password expired" }));
    renderWith(<InitialLogin />);
    fill();
    await click("Continue");
    expect(showToast).toHaveBeenCalledWith("Temporary password expired", "error");
    expect(navigate).not.toHaveBeenCalled();
  });

  it("spins from the slice's loading flag while the request is pending, then releases", async () => {
    let settle;
    axios.post.mockReturnValue(new Promise((r) => (settle = r)));
    const { store } = renderWith(<InitialLogin />);
    fill();
    await click("Continue");
    expect(store.getState().auth.loading).toBe(true);
    expect(screen.getByRole("button", { name: "Loading" })).toBeDisabled();

    await act(async () => settle({ data: loginBody }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Continue" })).not.toBeDisabled()
    );
  });

  it("refuses a short password without calling the server", async () => {
    renderWith(<InitialLogin />);
    type("Please Enter your email", "new@example.com");
    type("Enter your Password", "short");
    await click("Continue");
    expect(showToast).toHaveBeenCalledWith(
      "Password must be at least 8 characters",
      "error"
    );
    expect(axios.post).not.toHaveBeenCalled();
  });
});

describe("AuthLayout", () => {
  it("wraps its children beside the welcome image and the logo", () => {
    render(
      <AuthLayout>
        <p>child content</p>
      </AuthLayout>
    );
    expect(screen.getByText("child content")).toBeInTheDocument();
    expect(screen.getByAltText("Welcome")).toBeInTheDocument();
    expect(screen.getByAltText("Logo")).toBeInTheDocument();
    expect(screen.getByText("child content").closest(".auth-form-container")).not.toBeNull();
  });
});
