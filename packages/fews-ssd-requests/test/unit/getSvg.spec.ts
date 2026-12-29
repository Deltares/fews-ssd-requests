import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { SsdWebserviceProvider } from "../../src/ssdWebserviceProvider";

const url = "https://example.com/rest/ssd?request=GetDisplay&ssd=panel";

describe("getSvg", function () {
  const fetchMock = vi.fn<(request: Request) => Promise<Response>>();

  beforeEach(() => {
    // Only the request matters here, so there is no answer to parse
    fetchMock.mockReset().mockResolvedValue(new Response("", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  const lastRequest = () => fetchMock.mock.lastCall![0];

  it("sends the same request as before without options", async function () {
    const provider = new SsdWebserviceProvider("https://example.com/rest");
    await expect(provider.getSvg(url)).rejects.toThrow("Fetch Error");
    expect(lastRequest().url).toBe(url);
    expect(lastRequest().cache).toBe("default");
  });

  it("gives the status of an HTTP error in the cause", async function () {
    const provider = new SsdWebserviceProvider("https://example.com/rest");
    await expect(provider.getSvg(url)).rejects.toMatchObject({
      cause: { status: 503 },
    });
  });

  it("cancels the request with the signal", async function () {
    const provider = new SsdWebserviceProvider("https://example.com/rest");
    const controller = new AbortController();
    await provider.getSvg(url, { signal: controller.signal }).catch(() => {});
    expect(lastRequest().signal.aborted).toBe(false);
    controller.abort();
    expect(lastRequest().signal.aborted).toBe(true);
  });

  it("does not send a request that is cancelled during the transform function", async function () {
    const controller = new AbortController();
    const provider = new SsdWebserviceProvider("https://example.com/rest", {
      transformRequestFn: async () => {
        controller.abort();
        return new Request(url);
      },
    });
    await expect(
      provider.getSvg(url, { signal: controller.signal })
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the settings of the transform function without a cache mode", async function () {
    const provider = new SsdWebserviceProvider("https://example.com/rest", {
      transformRequestFn: async (request) =>
        new Request(request, {
          cache: "no-store",
          referrerPolicy: "no-referrer",
        }),
    });
    const { signal } = new AbortController();
    await provider.getSvg(url, { signal }).catch(() => {});
    expect(lastRequest().cache).toBe("no-store");
    expect(lastRequest().referrerPolicy).toBe("no-referrer");
  });

  it("keeps the referrer policy with a cache mode", async function () {
    const provider = new SsdWebserviceProvider("https://example.com/rest", {
      transformRequestFn: async (request) =>
        new Request(request, { referrerPolicy: "no-referrer" }),
    });
    await provider.getSvg(url, { cache: "reload" }).catch(() => {});
    expect(lastRequest().cache).toBe("reload");
    expect(lastRequest().referrerPolicy).toBe("no-referrer");
  });

  it("does not store what the transform function forbids to store", async function () {
    const provider = new SsdWebserviceProvider("https://example.com/rest", {
      transformRequestFn: async (request) =>
        new Request(request, { cache: "no-store" }),
    });
    await provider.getSvg(url, { cache: "reload" }).catch(() => {});
    expect(lastRequest().cache).toBe("no-store");
  });

  it("keeps the cache mode and the headers of the transform function", async function () {
    const provider = new SsdWebserviceProvider("https://example.com/rest", {
      transformRequestFn: async () =>
        new Request(url, { headers: { Authorization: "Bearer test" } }),
    });
    await provider.getSvg(url, { cache: "reload" }).catch(() => {});
    expect(lastRequest().cache).toBe("reload");
    expect([...lastRequest().headers]).toEqual([
      ["authorization", "Bearer test"],
    ]);
  });
});
