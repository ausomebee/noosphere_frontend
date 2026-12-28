import { describe, it, expect } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import useAuth from "../hooks/useAuth";
import authReducer, {
  ClientLogin,
  logout,
  setTokens,
  updateUser,
} from "../ReduxStore/features/authentication";

/**
 * useAuth read off the real auth slice (state.auth), driven by the slice's
 * own actions, so the hook is checked against the shapes the app actually
 * produces rather than a hand-written state object.
 */

const loginPayload = {
  data: {
    id: "u1",
    firstName: "Ada",
    lastName: "Lovelace",
    avatarUrl: "a.png",
    accessToken: "at-1",
    refreshToken: "rt-1",
    tenantLinks: [
      { id: "tc1", clientId: "c1", tenantId: "t1" },
      { id: "tc2", clientId: "c2", tenantId: "t2" },
    ],
  },
};

const setup = () => {
  const store = configureStore({ reducer: { auth: authReducer } });
  const wrapper = ({ children }) => <Provider store={store}>{children}</Provider>;
  const hook = renderHook(() => useAuth(), { wrapper });
  const dispatch = (action) => act(() => store.dispatch(action));
  return { store, hook, dispatch };
};

const fulfilled = (payload = loginPayload) =>
  ClientLogin.fulfilled(payload, "req", { email: "a@b.c", password: "x" });

describe("useAuth on the real auth slice", () => {
  it("reports a signed-out client with safe defaults from the initial state", () => {
    const { hook } = setup();
    expect(hook.result.current).toMatchObject({
      isAuthenticated: false,
      user: null,
      userId: null,
      firstName: "",
      lastName: "",
      avatarUrl: null,
      clientId: null,
      tenantClientId: null,
      tenantId: null,
    });
    // `null || undefined` yields undefined; either way no token is exposed.
    expect(hook.result.current.accessToken).toBeFalsy();
    expect(hook.result.current.refreshToken).toBeFalsy();
  });

  it("exposes the user, tokens and first tenant link after a successful login", () => {
    const { hook, dispatch } = setup();
    dispatch(fulfilled());
    expect(hook.result.current).toMatchObject({
      isAuthenticated: true,
      accessToken: "at-1",
      refreshToken: "rt-1",
      userId: "u1",
      firstName: "Ada",
      lastName: "Lovelace",
      avatarUrl: "a.png",
      clientId: "c1",
      tenantClientId: "tc1",
      tenantId: "t1",
    });
  });

  it("picks up rotated tokens from setTokens", () => {
    const { hook, dispatch } = setup();
    dispatch(fulfilled());
    dispatch(setTokens({ accessToken: "at-2", refreshToken: "rt-2" }));
    expect(hook.result.current.accessToken).toBe("at-2");
    expect(hook.result.current.refreshToken).toBe("rt-2");
  });

  it("keeps the tenant link when a profile update only changes the name", () => {
    const { hook, dispatch } = setup();
    dispatch(fulfilled());
    dispatch(updateUser({ firstName: "Augusta" }));
    expect(hook.result.current.firstName).toBe("Augusta");
    expect(hook.result.current.lastName).toBe("Lovelace");
    expect(hook.result.current.tenantClientId).toBe("tc1");
  });

  it("returns to the signed-out defaults after logout", () => {
    const { hook, dispatch } = setup();
    dispatch(fulfilled());
    dispatch(logout());
    expect(hook.result.current.isAuthenticated).toBe(false);
    expect(hook.result.current.accessToken).toBeFalsy();
    expect(hook.result.current.userId).toBeNull();
    expect(hook.result.current.tenantId).toBeNull();
  });

  it("is signed out after a rejected login, even if a session existed", () => {
    const { hook, dispatch } = setup();
    dispatch(fulfilled());
    dispatch(ClientLogin.rejected(null, "req", {}, "Invalid credentials"));
    expect(hook.result.current.isAuthenticated).toBe(false);
    expect(hook.result.current.user).toBeNull();
    expect(hook.result.current.accessToken).toBeFalsy();
  });

  it("reads userId from a userId field when the backend sends no id", () => {
    const { hook, dispatch } = setup();
    dispatch(fulfilled({ data: { userId: "legacy-7", accessToken: "a", refreshToken: "r" } }));
    expect(hook.result.current.userId).toBe("legacy-7");
    expect(hook.result.current.clientId).toBeNull();
  });

  it("falls back to a token on the user record when the top-level one is cleared", () => {
    const { hook, dispatch } = setup();
    dispatch(fulfilled());
    dispatch(setTokens({ accessToken: null, refreshToken: null }));
    // The user record from login still carries its original tokens.
    expect(hook.result.current.accessToken).toBe("at-1");
    expect(hook.result.current.refreshToken).toBe("rt-1");
  });
});
