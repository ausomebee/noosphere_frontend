import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import axios from "axios";

vi.mock("axios");
vi.mock("../Helper/fingerprint", () => ({ getFingerprint: () => "fp-forgot" }));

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

import ForgotPassword from "../Pages/Authentication/ForgotPassword/ForgotPassword";
import CheckEmail from "../Pages/Authentication/ForgotPassword/CheckEmail";

/**
 * Forgot-password request and the "check your email" resend, through the real
 * authApis module with axios stubbed.
 */

const NETWORK_MESSAGE = "Can't reach the server. Check your connection and try again.";

const click = (name) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });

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

describe("ForgotPassword against the real API module", () => {
  const renderPage = () =>
    render(
      <MemoryRouter>
        <ForgotPassword />
      </MemoryRouter>
    );
  const typeEmail = (v) =>
    fireEvent.input(screen.getByPlaceholderText("Enter your email"), { target: { value: v } });

  it("posts the email in the body to the reset endpoint with the fingerprint header", async () => {
    axios.post.mockResolvedValue({ data: { status: "ok", message: "If the account exists, an email was sent" } });
    renderPage();
    typeEmail("ada@example.com");
    await click("Reset password");

    const [url, body, config] = axios.post.mock.calls[0];
    expect(url).toMatch(/\/client\/initiate\/password-reset$/);
    expect(url).not.toContain("ada@example.com");
    expect(body).toEqual({ email: "ada@example.com" });
    expect(config.headers["x-fingerprint"]).toBe("fp-forgot");
    expect(showToast).toHaveBeenCalledWith("If the account exists, an email was sent", "success");
    expect(navigate).toHaveBeenCalledWith("/checkEmail", { state: { email: "ada@example.com" } });
  });

  it("uses its own success wording when an 'ok' reply has no message", async () => {
    axios.post.mockResolvedValue({ data: { status: "ok" } });
    renderPage();
    typeEmail("ada@example.com");
    await click("Reset password");
    expect(showToast).toHaveBeenCalledWith("Password reset email sent successfully!", "success");
  });

  it("shows the backend's rate-limit message and stays on the page", async () => {
    axios.post.mockRejectedValue(httpError(429, { message: "Too many reset requests" }));
    renderPage();
    typeEmail("ada@example.com");
    await click("Reset password");
    expect(showToast).toHaveBeenCalledWith("Too many reset requests", "error");
    expect(navigate).not.toHaveBeenCalled();
  });

  it("falls back to the API module's message when a 500 carries no body message", async () => {
    axios.post.mockRejectedValue(httpError(500, {}));
    renderPage();
    typeEmail("ada@example.com");
    await click("Reset password");
    expect(showToast).toHaveBeenCalledWith("Forget Password Email failed", "error");
  });

  it("shows the connection message on a network drop", async () => {
    axios.post.mockRejectedValue(new Error("Network Error"));
    renderPage();
    typeEmail("ada@example.com");
    await click("Reset password");
    expect(showToast).toHaveBeenCalledWith(NETWORK_MESSAGE, "error");
    expect(screen.getByRole("button", { name: "Reset password" })).not.toBeDisabled();
  });

  it("treats a 200 with an unexpected body as a failure and shows its message", async () => {
    axios.post.mockResolvedValue({ data: { status: "error", message: "Mail service unavailable" } });
    renderPage();
    typeEmail("ada@example.com");
    await click("Reset password");
    expect(showToast).toHaveBeenCalledWith("Mail service unavailable", "error");
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe("CheckEmail resend against the real API module", () => {
  const renderPage = (state = { email: "ada@example.com" }) =>
    render(
      <MemoryRouter initialEntries={[{ pathname: "/checkEmail", state }]}>
        <CheckEmail />
      </MemoryRouter>
    );

  it("resends to the carried address via the reset endpoint", async () => {
    axios.post.mockResolvedValue({ data: { status: "ok" } });
    renderPage();
    await click("Resend it");
    expect(axios.post.mock.calls[0][1]).toEqual({ email: "ada@example.com" });
    expect(showToast).toHaveBeenCalledWith("Reset email resent successfully!", "success");
  });

  it("shows the connection message when the resend cannot reach the server", async () => {
    axios.post.mockRejectedValue(new Error("Network Error"));
    renderPage();
    await click("Resend it");
    expect(showToast).toHaveBeenCalledWith(NETWORK_MESSAGE, "error");
  });

  it("shows the backend's message when the resend is refused", async () => {
    axios.post.mockRejectedValue(httpError(429, { message: "Slow down" }));
    renderPage();
    await click("Resend it");
    expect(showToast).toHaveBeenCalledWith("Slow down", "error");
  });

  it("allows another resend once 45 seconds have passed", async () => {
    axios.post.mockResolvedValue({ data: { status: "ok" } });
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    renderPage();

    await click("Resend it");
    now += 10_000;
    await click("Resend it");
    expect(showToast).toHaveBeenLastCalledWith("Please wait a moment before resending", "info");
    expect(axios.post).toHaveBeenCalledTimes(1);

    now += 40_000;
    await click("Resend it");
    expect(axios.post).toHaveBeenCalledTimes(2);
    expect(showToast).toHaveBeenLastCalledWith("Reset email resent successfully!", "success");
  });

  it("disables the resend control while the request is in flight", async () => {
    let settle;
    axios.post.mockReturnValue(new Promise((r) => (settle = r)));
    renderPage();
    const btn = screen.getByRole("button", { name: "Resend it" });
    await click("Resend it");
    expect(btn).toBeDisabled();
    expect(btn).not.toHaveTextContent("Resend it");
    await act(async () => settle({ data: {} }));
    expect(screen.getByRole("button", { name: "Resend it" })).not.toBeDisabled();
  });
});
