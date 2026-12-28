import { describe, it, expect, vi, beforeEach } from "vitest";
import { configureStore } from "@reduxjs/toolkit";

const h = vi.hoisted(() => ({ ClientLogin: vi.fn() }));
vi.mock("../api/authApis", () => ({ default: { ClientLogin: (...a) => h.ClientLogin(...a) } }));

import rootReducer from "../ReduxStore/rootReducer";
import tenantReducer, { setSubdomain, setLoading } from "../ReduxStore/features/tenantSlice";
import { ClientLogin, logout } from "../ReduxStore/features/authentication";

const makeStore = () =>
  configureStore({
    reducer: rootReducer,
    middleware: (gdm) => gdm({ serializableCheck: false }),
  });

beforeEach(() => {
  h.ClientLogin = vi.fn();
});

describe("rootReducer shape", () => {
  it("mounts the client auth slice at state.auth (not state.authentication)", () => {
    const state = makeStore().getState();
    expect(state).toHaveProperty("auth");
    expect(state).not.toHaveProperty("authentication");
    expect(state.auth).toMatchObject({ isAuthenticated: false, accessToken: null, loading: false });
    expect(state).toHaveProperty("subDomain");
    expect(state).toHaveProperty("formBuilder");
    expect(state).toHaveProperty("formResponse");
  });
});

describe("tenantSlice", () => {
  it("starts loading with no subdomain", () => {
    expect(tenantReducer(undefined, { type: "@@init" })).toEqual({ subdomain: null, loading: true });
  });

  it("setSubdomain stores the subdomain and ends loading", () => {
    const store = makeStore();
    store.dispatch(setSubdomain("acme"));
    expect(store.getState().subDomain).toEqual({ subdomain: "acme", loading: false });
  });

  it("setLoading toggles loading independently", () => {
    const s = tenantReducer({ subdomain: "acme", loading: false }, setLoading(true));
    expect(s).toEqual({ subdomain: "acme", loading: true });
  });
});

describe("ClientLogin thunk through the real store", () => {
  it("sets loading while the request is pending", async () => {
    let resolve;
    h.ClientLogin.mockReturnValue(new Promise((r) => { resolve = r; }));
    const store = makeStore();
    const p = store.dispatch(ClientLogin({ email: "a@b.co", password: "x" }));
    expect(store.getState().auth.loading).toBe(true);
    expect(store.getState().auth.error).toBeNull();
    resolve({ data: { data: { id: 1, accessToken: "at", refreshToken: "rt" } } });
    await p;
    expect(store.getState().auth.loading).toBe(false);
  });

  it("stores the user and tokens on success and passes credentials through", async () => {
    h.ClientLogin.mockResolvedValue({
      data: { data: { id: 7, email: "a@b.co", accessToken: "at", refreshToken: "rt" } },
    });
    const store = makeStore();
    await store.dispatch(ClientLogin({ email: "a@b.co", password: "pw" }));
    expect(h.ClientLogin).toHaveBeenCalledWith({ email: "a@b.co", password: "pw" });
    expect(store.getState().auth).toMatchObject({
      isAuthenticated: true,
      accessToken: "at",
      refreshToken: "rt",
      user: { id: 7, email: "a@b.co" },
    });
  });

  it("surfaces the backend's error message on failure", async () => {
    const err = new Error("Request failed");
    err.response = { data: { message: "Invalid email or password" } };
    h.ClientLogin.mockImplementation(async () => { throw err; });
    const store = makeStore();
    const action = await store.dispatch(ClientLogin({ email: "a@b.co", password: "bad" }));
    expect(action.payload).toBe("Invalid email or password");
    expect(store.getState().auth).toMatchObject({
      error: "Invalid email or password",
      isAuthenticated: false,
      accessToken: null,
      loading: false,
    });
  });

  it("falls back to the error's own message when the backend sent none", async () => {
    h.ClientLogin.mockImplementation(async () => {
      throw new Error("Can't reach the server. Check your connection and try again.");
    });
    const store = makeStore();
    await store.dispatch(ClientLogin({ email: "a@b.co", password: "x" }));
    expect(store.getState().auth.error).toMatch(/Can't reach the server/);
  });

  it("a failed retry clears a previous session's tokens", async () => {
    h.ClientLogin.mockResolvedValueOnce({ data: { data: { id: 1, accessToken: "at", refreshToken: "rt" } } });
    const store = makeStore();
    await store.dispatch(ClientLogin({ email: "a@b.co", password: "x" }));
    h.ClientLogin.mockRejectedValueOnce(Object.assign(new Error("x"), { response: { data: { message: "Locked" } } }));
    await store.dispatch(ClientLogin({ email: "a@b.co", password: "x" }));
    expect(store.getState().auth).toMatchObject({ user: null, accessToken: null, refreshToken: null, error: "Locked" });
  });

  it("logout after login resets auth but leaves other slices alone", async () => {
    h.ClientLogin.mockResolvedValue({ data: { data: { id: 1, accessToken: "at", refreshToken: "rt" } } });
    const store = makeStore();
    store.dispatch(setSubdomain("acme"));
    await store.dispatch(ClientLogin({ email: "a@b.co", password: "x" }));
    store.dispatch(logout());
    expect(store.getState().auth).toMatchObject({ isAuthenticated: false, user: null, accessToken: null });
    expect(store.getState().subDomain.subdomain).toBe("acme");
  });
});
