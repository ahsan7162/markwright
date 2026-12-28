// HTML from a file, made safe to show or to hand on: nothing in it runs, and nothing asks for passwords.
const ACTIVE = "script, iframe, frame, object, embed, applet, link, meta, base, form, input, button, select, textarea, dialog, portal, noscript, template";
const isScript = (address: string) => /^(?:javascript|vbscript|data:text\/html)/i.test(address.replace(/[\s\u0000-\u001f]+/g, ""));

/** Reading it this way runs and loads nothing. */
export function cleanHtml(html: string): HTMLElement {
  const { body } = new DOMParser().parseFromString(`<body>${html}`, "text/html");
  body.querySelectorAll(ACTIVE).forEach((element) => element.remove());
  for (const element of Array.from(body.querySelectorAll("*"))) {
    for (const { name, value } of Array.from(element.attributes)) if (/^on/i.test(name) || /^(?:srcdoc|ping|formaction)$/i.test(name) || isScript(value)) element.removeAttribute(name);
  }
  return body;
}

/** There is something to see. */
export const showsSomething = (html: string) => {
  const body = cleanHtml(html);
  return !!body.textContent?.trim() || body.querySelector("img, svg, hr, table, video, picture") !== null;
};

/**
 * A page for a frame that may do nothing (`sandbox=""`). It loads only the images of this project: whoever wrote
 * the file must not see that it was opened. A link would open in the frame, so there are none.
 */
export function sealedPage(html: string, imageSrc: (src: string) => string): string {
  const body = cleanHtml(html);
  const images: string[] = [];
  for (const element of Array.from(body.querySelectorAll("*"))) {
    for (const name of ["href", "xlink:href", "action", "background", "poster", "srcset", "target"]) element.removeAttribute(name);
    const src = element.getAttribute("src");
    if (src === null || /^data:image\//i.test(src)) continue;
    const shown = element.localName === "img" ? imageSrc(src) : src;
    if (shown === src) element.removeAttribute("src");
    else {
      const { href } = new URL(shown, document.baseURI);
      element.setAttribute("src", href);
      images.push(href.replace(/[;,\s']/g, (sign) => `%${sign.charCodeAt(0).toString(16)}`));
    }
  }
  const allowed = `default-src 'none'; style-src 'unsafe-inline'; img-src data: ${[...new Set(images)].join(" ")}`;
  const head = document.createElement("meta");
  head.httpEquiv = "Content-Security-Policy";
  head.content = allowed;
  return `<!doctype html><html><head>${head.outerHTML}<style>:root{color-scheme:light;background:#fff}body{margin:8px;font:14px/1.6 system-ui,sans-serif;overflow-wrap:anywhere}img{max-width:100%}</style></head>${body.outerHTML}</html>`;
}
