// Save an image beside the open file, as `assets/name.png`.
import type { useSdk } from "@get-bb/plugin-sdk/app";
import type { SavedImage } from "../editor/images";
import type { ResolvedFile } from "./resolve-file";

type Sdk = ReturnType<typeof useSdk>;

const FOLDER = "assets";
/** What every browser shows in a page. */
const KINDS: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/avif": "avif", "image/svg+xml": "svg" };
const MAX_MB = 20;

/** A name that a link can hold as it is. Screenshots are all "image.png" when pasted, so those get the time. */
export function imageName({ name, type }: Pick<File, "name" | "type">, now = new Date()): { name: string; alt: string } {
  const own = name.normalize().replace(/\.[^.]*$/, "");
  const base = Array.from(own.replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-").replace(/^[.-]+|[.-]+$/g, "")).slice(0, 80).join("");
  if (base && !/^image$/i.test(base)) return { name: `${base}.${KINDS[type]}`, alt: own.trim() };
  const two = (part: number) => String(part).padStart(2, "0");
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(two).join("-");
  return { name: `image-${day}-${[now.getHours(), now.getMinutes(), now.getSeconds()].map(two).join("")}.${KINDS[type]}`, alt: "" };
}

const base64Of = (image: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("it can't be read. Is it a folder?"));
    reader.readAsDataURL(image);
  });

/** Never over a file that is there: the next one is `name-2.png`. */
export async function saveImage(sdk: Sdk, file: ResolvedFile, image: File): Promise<SavedImage> {
  if (!KINDS[image.type]) throw new Error("only PNG, JPEG, GIF, WebP, AVIF and SVG images can be added.");
  if (image.size > MAX_MB * 1024 * 1024) throw new Error(`it is over ${MAX_MB} MB.`);
  const content = await base64Of(image);
  const { name, alt } = imageName(image);
  for (let copy = 1; copy < 1000; copy += 1) {
    const src = `${FOLDER}/${copy === 1 ? name : name.replace(/\.\w+$/, `-${copy}$&`)}`;
    const path = `${file.dir.replace(/\/+$/, "")}/${src}`;
    const result = await sdk.files.write({ hostId: file.hostId, path, rootPath: file.rootPath, content, contentEncoding: "base64", createParents: true, expectedSha256: null });
    if (result.outcome === "written") return { src, alt };
  }
  throw new Error("there are too many with this name.");
}
