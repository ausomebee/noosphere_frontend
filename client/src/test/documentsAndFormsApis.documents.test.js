import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * The documents-and-forms API layer, beyond the endpoint smoke checks in
 * documentsAndFormsApis.test.js: the request bodies the backend contract
 * depends on, the backend's own error message reaching the caller (with each
 * call's fallback wording when there is none), and the response shapes the
 * pages read back.
 */

const http = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  factory: vi.fn(),
}));
vi.mock("../Helper/AxiosInterceptor", () => ({
  default: (...args) => {
    http.factory(...args);
    return { get: http.get, post: http.post, patch: http.patch };
  },
}));

import api, { UpdateFolderName, CreateNewFile } from "../api/documentsAndFormsApis";

const auth = { accessToken: "at-1", refreshToken: "rt-1" };
const backendError = (message) => ({ response: { data: { message } } });
const networkError = () => new Error("Network Error");

beforeEach(() => {
  vi.clearAllMocks();
});

describe("authentication", () => {
  it("builds the request client with the caller's own tokens", async () => {
    http.get.mockResolvedValue({ data: { data: [] } });
    await api.GetAllFolders({ clientTenantId: "ct1", ...auth });
    expect(http.factory).toHaveBeenCalledWith("at-1", "rt-1");
  });
});

describe("renaming a folder", () => {
  it("patches the folder by id with only the new name", async () => {
    http.patch.mockResolvedValue({ data: { ok: true } });
    const res = await UpdateFolderName({ folderId: "fo9", name: "Reports", ...auth });
    expect(http.patch).toHaveBeenCalledWith(
      expect.stringMatching(/\/client-folders\/fo9$/),
      { name: "Reports" }
    );
    expect(res).toEqual({ data: { ok: true } });
  });

  it("surfaces the backend's message when the rename is refused", async () => {
    http.patch.mockRejectedValue(backendError("A folder with that name already exists"));
    await expect(
      api.UpdateFolderName({ folderId: "fo9", name: "Dup", ...auth })
    ).rejects.toThrow("A folder with that name already exists");
  });

  it("falls back to its own wording when the backend says nothing", async () => {
    http.patch.mockRejectedValue(networkError());
    await expect(
      api.UpdateFolderName({ folderId: "fo9", name: "X", ...auth })
    ).rejects.toThrow("Rename folder failed");
  });
});

describe("creating a file record", () => {
  const base = {
    clientTenantId: "ct1",
    name: "scan.pdf",
    url: "https://cdn/scan.pdf",
    size: "2 MB",
    fileType: "pdf",
    ...auth,
  };

  it("sends no folderId at all for a standalone file", async () => {
    http.post.mockResolvedValue({});
    await CreateNewFile({ ...base, folderId: null });
    const body = http.post.mock.calls[0][1];
    expect(body).toEqual({
      clientTenantId: "ct1",
      name: "scan.pdf",
      url: "https://cdn/scan.pdf",
      size: "2 MB",
      fileType: "pdf",
    });
    expect("folderId" in body).toBe(false);
  });

  it("omits an empty-string folderId the same way", async () => {
    http.post.mockResolvedValue({});
    await CreateNewFile({ ...base, folderId: "" });
    expect("folderId" in http.post.mock.calls[0][1]).toBe(false);
  });

  it("surfaces the backend's message for a refused upload", async () => {
    http.post.mockRejectedValue(backendError("File type not allowed"));
    await expect(CreateNewFile(base)).rejects.toThrow("File type not allowed");
  });
});

describe("creating a folder", () => {
  it("falls back to its own wording on a network failure", async () => {
    http.post.mockRejectedValue(networkError());
    await expect(
      api.CreateNewFolder({ clientTenantId: "ct1", folderName: "A", ...auth })
    ).rejects.toThrow("Create new folder failed");
  });
});

describe("attaching documents to a request", () => {
  it("prefixes the name and sends the tenant link under tenantClientId", async () => {
    http.post.mockResolvedValue({ data: {} });
    const documentDetails = { doc1: { url: "u", fileType: "pdf" } };
    await api.AttachDocumentsToRequest({
      clientTenantId: "ct1",
      name: "Insurance card",
      documentDetails,
      requestId: "rq1",
      ...auth,
    });
    expect(http.post).toHaveBeenCalledWith(
      expect.stringMatching(/\/client-documents$/),
      {
        tenantClientId: "ct1",
        name: "Documents request Uploaded - Insurance card",
        documentDetails,
        requestId: "rq1",
      }
    );
  });

  it("surfaces the backend's message when the attachment is refused", async () => {
    http.post.mockRejectedValue(backendError("Request already fulfilled"));
    await expect(
      api.AttachDocumentsToRequest({ clientTenantId: "ct1", name: "x", requestId: "r", ...auth })
    ).rejects.toThrow("Request already fulfilled");
  });
});

describe("forms", () => {
  it("returns the body of the form fetch, not the whole response", async () => {
    http.get.mockResolvedValue({ status: 200, data: { success: true, data: { id: "f1" } } });
    const out = await api.GetFormWithItsFields({ formId: "f1", ...auth });
    expect(http.get).toHaveBeenCalledWith(expect.stringMatching(/\/forms\/client\/f1$/));
    expect(out).toEqual({ success: true, data: { id: "f1" } });
  });

  it("posts a response with exactly the four contract fields and returns the body", async () => {
    http.post.mockResolvedValue({ data: { success: true, data: { id: "resp1" } } });
    const responseFields = [{ formFieldId: "q1", value: "yes" }];
    const out = await api.CreateFormResponseField({
      formId: "f1",
      tenantId: "t1",
      submittedBy: "u1",
      responseFields,
      ...auth,
    });
    expect(http.post).toHaveBeenCalledWith(
      expect.stringMatching(/\/form-responses\/client$/),
      { formId: "f1", tenantId: "t1", submittedBy: "u1", responseFields }
    );
    expect(out).toEqual({ success: true, data: { id: "resp1" } });
  });

  it("falls back to its own wording when a submit fails with no message", async () => {
    http.post.mockRejectedValue(networkError());
    await expect(
      api.CreateFormResponseField({ formId: "f1", responseFields: [], ...auth })
    ).rejects.toThrow("Create form response field failed");
  });
});

describe("each read call's fallback wording", () => {
  const cases = [
    ["GetAllFiles", { clientTenantId: "ct1" }, "Get all file failed"],
    ["GetRecentFiles", { clientTenantId: "ct1" }, "Get recent files failed"],
    ["GetAllFilesInFolder", { folderId: "fo1" }, "Get files in folder failed"],
    ["GetAllFolders", { clientTenantId: "ct1" }, "Get folders failed"],
    ["GetAllRequestDocuments", { clientTenantId: "ct1" }, "Get all request documents failed"],
    [
      "GetCountsForDocumentRequests",
      { clientTenantId: "ct1" },
      "Get counts for document requests failed",
    ],
    ["GetAllClientForms", { clientTenantId: "ct1" }, "Get all client forms failed"],
    ["GetFormsCounts", { clientTenantId: "ct1" }, "Get client forms counts failed"],
    ["GetFormWithItsFields", { formId: "f1" }, "Get form with its fields failed"],
  ];

  it.each(cases)("%s uses its own message when the backend gives none", async (fn, args, msg) => {
    http.get.mockRejectedValue(networkError());
    await expect(api[fn]({ ...args, ...auth })).rejects.toThrow(msg);
  });

  it.each(cases)("%s prefers the backend's message", async (fn, args) => {
    http.get.mockRejectedValue(backendError("Session belongs to another tenant"));
    await expect(api[fn]({ ...args, ...auth })).rejects.toThrow(
      "Session belongs to another tenant"
    );
  });
});

describe("PrepareResponsePayload", () => {
  it("trims text answers and drops blank ones", async () => {
    const out = await api.PrepareResponsePayload(
      { q1: "  yes  ", q2: "   ", q3: "" },
      {},
      {}
    );
    expect(out).toEqual([{ formFieldId: "q1", value: "yes" }]);
  });

  it("encodes each file as name, type and bare base64 in one JSON value", async () => {
    const f = new File(["hello"], "a.txt", { type: "text/plain" });
    const out = await api.PrepareResponsePayload({}, { q2: [f] }, {});
    expect(out).toHaveLength(1);
    expect(out[0].formFieldId).toBe("q2");
    expect(JSON.parse(out[0].value)).toEqual([
      { fileName: "a.txt", fileType: "text/plain", base64Data: btoa("hello") },
    ]);
  });

  it("orders text, then files, then signatures, and skips an empty signature", async () => {
    const f = new File(["x"], "b.txt", { type: "text/plain" });
    const out = await api.PrepareResponsePayload(
      { t: "a" },
      { f: [f] },
      { s: "Jane Doe", empty: "" }
    );
    expect(out.map((r) => r.formFieldId)).toEqual(["t", "f", "s"]);
    expect(out[2].value).toBe("Jane Doe");
  });
});
