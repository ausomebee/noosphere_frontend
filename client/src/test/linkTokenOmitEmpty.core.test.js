import { describe, it, expect } from "vitest";
import { readLinkToken, MISSING_LINK_TOKEN_MESSAGE } from "../Helper/linkToken";
import omitEmpty from "../Helper/omitEmpty";

describe("readLinkToken", () => {
  it("returns the trimmed token from the query string", () => {
    expect(readLinkToken(new URLSearchParams("?token=%20abc123%20"))).toBe("abc123");
  });

  it("returns null when the token is missing, empty or whitespace", () => {
    expect(readLinkToken(new URLSearchParams(""))).toBeNull();
    expect(readLinkToken(new URLSearchParams("?token="))).toBeNull();
    expect(readLinkToken(new URLSearchParams("?token=%20%20"))).toBeNull();
  });

  it("returns null when no search params are given", () => {
    expect(readLinkToken(undefined)).toBeNull();
    expect(readLinkToken(null)).toBeNull();
  });

  it("exposes a user-facing message for a broken link", () => {
    expect(MISSING_LINK_TOKEN_MESSAGE).toMatch(/request a new one/i);
  });
});

describe("omitEmpty", () => {
  it("drops undefined, null, blank strings and empty arrays", () => {
    expect(
      omitEmpty({ a: undefined, b: null, c: "", d: "   ", e: [], keep: "x" }),
    ).toEqual({ keep: "x" });
  });

  it("keeps meaningful falsy values and non-empty collections", () => {
    const nested = { inner: "" };
    expect(omitEmpty({ f: false, z: 0, arr: [0], obj: nested, emptyObj: {} })).toEqual({
      f: false,
      z: 0,
      arr: [0],
      obj: nested,
      emptyObj: {},
    });
  });

  it("is shallow and does not mutate the input", () => {
    const input = { a: "", b: { c: "" } };
    const out = omitEmpty(input);
    expect(out).toEqual({ b: { c: "" } });
    expect(input).toEqual({ a: "", b: { c: "" } });
    expect(out).not.toBe(input);
  });

  it("returns non-object inputs unchanged", () => {
    const arr = ["", null];
    expect(omitEmpty(arr)).toBe(arr);
    expect(omitEmpty(null)).toBeNull();
    expect(omitEmpty("str")).toBe("str");
    expect(omitEmpty(undefined)).toBeUndefined();
  });
});
