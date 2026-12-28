import { describe, it, expect } from "vitest";
import * as yup from "yup";
import { passwordSchema, confirmPasswordSchema } from "../Helper/passwordValidation";
import { PASSWORD_RULES } from "../Components/Input/Inputs";

const firstError = async (schema, value) => {
  try {
    await schema.validate(value);
    return null;
  } catch (e) {
    return e.message;
  }
};

describe("passwordSchema", () => {
  it("requires a value and names the field in the message", async () => {
    expect(await firstError(passwordSchema(), "")).toBe("Password is required");
    expect(await firstError(passwordSchema("New password"), undefined)).toBe(
      "New password is required",
    );
  });

  it.each([
    ["Ab1!", "At least 8 characters"],
    ["abcdefg1!", "One uppercase letter"],
    ["ABCDEFG1!", "One lowercase letter"],
    ["Abcdefgh!", "One number"],
    ["Abcdefgh1", "One special character"],
  ])("rejects %s with '%s'", async (value, message) => {
    expect(await firstError(passwordSchema(), value)).toBe(message);
  });

  it("accepts a password meeting every rule", async () => {
    expect(await firstError(passwordSchema(), "Str0ng!pass")).toBeNull();
  });

  it("agrees with the strength checklist rules for a range of inputs", async () => {
    const samples = ["", "a", "Abcdefgh", "Abcdefg1", "abcdefg1!", "Abcdef1 ", "Str0ng!pass", "ÄBCdefg1"];
    for (const s of samples) {
      const checklistOk = PASSWORD_RULES.every((r) => r.test(s));
      const schemaOk = (await firstError(passwordSchema(), s)) === null;
      expect({ s, ok: schemaOk }).toEqual({ s, ok: checklistOk });
    }
  });
});

describe("confirmPasswordSchema", () => {
  const form = yup.object({
    password: passwordSchema(),
    confirm: confirmPasswordSchema("password"),
  });

  it("rejects a mismatched confirm value", async () => {
    await expect(
      form.validateAt("confirm", { password: "Str0ng!pass", confirm: "Str0ng!pasX" }),
    ).rejects.toThrow("Passwords must match");
  });

  it("rejects an empty confirm field (yup checks oneOf before required, so the message is the mismatch one)", async () => {
    await expect(
      form.validateAt("confirm", { password: "Str0ng!pass", confirm: "" }),
    ).rejects.toThrow("Passwords must match");
  });

  it("uses the 'Confirm password is required' label when both fields are empty", async () => {
    await expect(
      form.validateAt("confirm", { password: undefined, confirm: undefined }),
    ).rejects.toThrow("Confirm password is required");
  });

  it("applies strength rules to the confirm value too", async () => {
    await expect(
      form.validateAt("confirm", { password: "weak", confirm: "weak" }),
    ).rejects.toThrow("At least 8 characters");
  });

  it("accepts matching strong passwords", async () => {
    await expect(
      form.validate({ password: "Str0ng!pass", confirm: "Str0ng!pass" }),
    ).resolves.toBeTruthy();
  });
});
