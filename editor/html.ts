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

// Like the document around it, in dark and in light, and like GitHub where that has a look of its own.
const LOOK =
  ":root{color-scheme:light dark}body{margin:0;display:flow-root;font:15px/1.7 system-ui,sans-serif;overflow-wrap:anywhere}body>:first-child{margin-top:0}body>:last-child{margin-bottom:0}" +
  "img{max-width:100%}a{color:LinkText}pre{white-space:pre-wrap}table{border-collapse:collapse}th,td{padding:6px 13px;border:1px solid #8886}";

const NOT_LOADED = "Image not loaded";

/**
 * A page for a frame that runs no scripts. It loads only the images of this project: whoever wrote
 * the file must not see that it was opened. A link would open in the frame, so there are none. Null: there is nothing to see in it.
 */
export function sealedPage(html: string, imageSrc: (src: string) => string): string | null {
  const body = cleanHtml(html);
  const images: string[] = [];
  /** The full address of an image of this project. */
  const own = (src: string): string | null => {
    const shown = imageSrc(src);
    if (shown === src) return null;
    const { href } = new URL(shown, document.baseURI);
    images.push(href.replace(/[;,\s']/g, (sign) => `%${sign.charCodeAt(0).toString(16)}`));
    return href;
  };
  for (const element of Array.from(body.querySelectorAll("*"))) {
    for (const name of ["href", "xlink:href", "action", "background", "poster", "target"]) element.removeAttribute(name);
    if (element.localName === "details") element.setAttribute("open", ""); // the frame takes no clicks
    const srcset = element.getAttribute("srcset");
    if (srcset !== null) {
      // `a.png 2x, b.png 600w`: a picture for each size, or for dark and light
      const sizes = srcset.split(/,\s+/).flatMap((entry) => {
        const [src = "", ...size] = entry.trim().split(/\s+/);
        const href = src && own(src);
        return href ? [[href, ...size].join(" ")] : [];
      });
      if (sizes.length) element.setAttribute("srcset", sizes.join(", "));
      else element.removeAttribute("srcset");
    }
    const src = element.getAttribute("src");
    if (src === null || /^data:image\//i.test(src)) continue;
    const href = element.localName === "img" ? own(src) : null;
    if (href) element.setAttribute("src", href);
    else {
      element.removeAttribute("src");
      if (!element.getAttribute("alt")) element.setAttribute("alt", NOT_LOADED);
    }
  }
  if (!body.textContent?.trim() && !body.querySelector(`svg, hr, img:not([alt="${NOT_LOADED}"])`)) return null;
  const allowed = `default-src 'none'; style-src 'unsafe-inline'; img-src data: ${[...new Set(images)].join(" ")}`;
  const head = document.createElement("meta");
  head.httpEquiv = "Content-Security-Policy";
  head.content = allowed;
  return `<!doctype html><html><head>${head.outerHTML}<style>${LOOK}</style></head>${body.outerHTML}</html>`;
}
