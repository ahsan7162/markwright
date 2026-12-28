// The document for other programs, and raw HTML shown in a sealed frame.
import { act, cleanup, fireEvent } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import { cleanHtml, sealedPage, showsSomething } from "../editor/html";
import { embedImages, pageOf, toHtml, wordFile } from "../opener/export-file";

Element.prototype.scrollIntoView = () => {};
Object.assign(Range.prototype, { getClientRects: () => [new DOMRect()], getBoundingClientRect: () => new DOMRect() });
afterEach(cleanup);

const BAD = `<p onclick="x()" align="center"><a href="java&#10;script:x()">a</a><img src="logo.png" onerror="x()"><img src="https://spy.dev/a.png"></p>
<script>x()</script><iframe src="https://a.dev"></iframe><meta http-equiv="refresh" content="0;url=https://a.dev"><base href="https://a.dev"><link rel="preconnect" href="https://a.dev"><form action="https://a.dev"><input name="password"></form><a href="https://a.dev">b</a>`;

describe("HTML of a file", () => {
  it("has nothing left that runs or asks", () => {
    const body = cleanHtml(BAD);
    expect(body.innerHTML.trim()).toBe('<p align="center"><a>a</a><img src="logo.png"><img src="https://spy.dev/a.png"></p>\n<a href="https://a.dev">b</a>');
  });

  it("is sealed: only the project's own images load, by their full address, and no link leads out", () => {
    const page = sealedPage(BAD, (src) => (src === "logo.png" ? "http://127.0.0.1/p/a;b/logo.png" : src));
    expect(page).not.toMatch(/spy\.dev|a\.dev|<script|<iframe|refresh|onerror|href=/);
    const policy = new DOMParser().parseFromString(page, "text/html").querySelector("meta")!.content;
    expect(policy).toBe("default-src 'none'; style-src 'unsafe-inline'; img-src data: http://127.0.0.1/p/a%3bb/logo.png");
  });

  it("shows nothing for a comment", () => {
    expect(["<!-- x -->", "<script>x</script>", "<br>", "<p>a</p>", '<img src="a.png">'].map(showsSomething)).toEqual([false, false, false, true, true]);
  });
});

describe("the document as HTML", () => {
  it("has the look of what Markdown can't say in HTML by itself", () => {
    const html = toHtml('---\ntitle: x\n---\n\n# A ==b==\n\n- [x] done\n- [ ] not\n\n> [!WARNING]\n> Hot\n\nText[^n] and [link][r].\n\n[^n]: A *note*.\n\n[r]: https://a.dev\n\n<b onclick="x()">c</b>\n').innerHTML;
    expect(html).toContain("<h1>A <mark>b</mark></h1>");
    expect(html).toMatch(/☑ done[\s\S]*☐ not/);
    expect(html).toContain("<blockquote>\n<p><strong>Warning</strong><br>Hot</p>");
    expect(html).toContain('Text<sup>1</sup> and <a href="https://a.dev">link</a>.');
    expect(html).toContain("<ol><li>A <em>note</em>.</li></ol>");
    expect(html).toContain("<b>c</b>");
    expect(html).not.toMatch(/title: x|\[!WARNING|\[\^n/);
  });

  it("leaves out the code of an MDX file", () => {
    expect(toHtml('import { A } from "a"\n\n# T\n', true).textContent!.trim()).toBe("T");
    expect(toHtml("import a from b\n").textContent!.trim()).toBe("import a from b");
  });

  const file = { hostId: "h", absPath: "/repo/docs/a.md", dir: "/repo/docs", rootPath: "/repo", target: {} } as never;
  const sdk = { files: { read: async ({ path }: { path: string }) => {
    if (path === "/repo/img/a b.png") return { content: "QUJD", contentEncoding: "base64", sizeBytes: 3 };
    throw new Error("none");
  } } } as never;

  it("takes the images of the project along, and says how many it couldn't", async () => {
    const body = toHtml("![a](../img/a%20b.png) ![b](gone.png) ![c](https://a.dev/c.png) ![d](../../../etc/x.png)");
    expect(await embedImages(body, sdk, file)).toBe(2);
    expect(Array.from(body.querySelectorAll("img")).map((image) => image.getAttribute("src"))).toEqual(["data:image/png;base64,QUJD", "gone.png", "https://a.dev/c.png", "../../../etc/x.png"]);
    const word = wordFile(body, "a");
    const [, page, image] = word.split("------=_markwright\r\n");
    expect(new TextDecoder().decode(Uint8Array.from(atob(page!.split("\r\n\r\n")[1]!), (sign) => sign.charCodeAt(0)))).toContain('src="file:///markwright/image-1.png"');
    expect(image).toContain("Content-Location: file:///markwright/image-1.png\r\nContent-Transfer-Encoding: base64\r\nContent-Type: image/png\r\n\r\nQUJD");
    expect(pageOf(body, "a <b>")).toContain("<title>a &lt;b></title>");
  });
});

it("previews an HTML block when asked, and exports from the panel", async () => {
  const content = '# Two T\n\n<p align="center">Hi</p>\n\n<!-- no -->\n\nEnd\n';
  const app = await loadPluginApp(() => import("../app"));
  const copied: object[] = [];
  const read = async ({ ref }: { ref?: string }) => {
    if (ref) throw new Error("not a git repository");
    return { content, contentEncoding: "utf8", sha256: "s", sizeBytes: 1, path: "/repo/a.md" };
  };
  const sdk = { environments: { get: async () => ({ id: "env_1", hostId: "h", path: "/repo" }) }, files: { read, write: async () => ({ outcome: "written", sha256: "w", sizeBytes: 1 }), createPreview: async () => ({ baseUrl: "http://127.0.0.1/p/" }) } };
  const view = renderSlot(app.fileOpeners[0]!, { path: "a.md", source: { kind: "workspace", environmentId: "env_1", threadId: null, projectId: null }, Original: () => <p>BB PREVIEW</p>, experimental_lineRange: null }, { sdk: sdk as never, experimental_copyToClipboard: async (content: object) => (copied.push(content), true) } as never);
  const dom = (await view.findByLabelText("Document")) as HTMLElement & { editor: Editor };
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(dom.querySelector("iframe")).toBeNull();
  const buttons = view.getAllByRole("button", { name: "Preview" });
  expect(buttons.length).toBe(1);
  fireEvent.click(buttons[0]!);
  const frame = dom.querySelector("iframe")!;
  expect([frame.getAttribute("sandbox"), frame.srcdoc.includes("Hi")]).toEqual(["", true]);
  expect(dom.editor.state.doc.childCount).toBe(4);
  fireEvent.click(view.getByRole("button", { name: "Hide preview" }));
  expect(dom.querySelector("iframe")).toBeNull();

  fireEvent.click(view.getByRole("button", { name: "Export" }));
  act(() => void dom.editor.commands.setTextSelection({ from: 1, to: 3 }));
  await act(async () => view.getByRole("button", { name: "Copy as rich text" }).click());
  expect(copied).toEqual([{ text: "Tw", html: "<p>Tw</p>\n" }]);
  expect(view.getByRole("region", { name: "Export" }).textContent).toContain("Copied what is selected.");
  view.lifecycle.unmount();
});
