import { describe, expect, it } from "vitest";
import { glideTo } from "../editor/glide";

describe("the mark of a list", () => {
  it("begins at its place, slides from there, and fades when nothing is chosen", () => {
    const at = (top: number) => ({ offsetLeft: 4, offsetTop: top, offsetWidth: 90, offsetHeight: 30 }) as HTMLElement;
    const mark = document.createElement("span");
    glideTo(mark, at(0));
    expect(mark.style).toMatchObject({ translate: "4px 0px", width: "90px", height: "30px", opacity: "1", transition: "none" });
    mark.style.transition = "";
    glideTo(mark, at(60));
    expect(mark.style).toMatchObject({ translate: "4px 60px", transition: "" });
    glideTo(mark, null);
    expect(mark.style.opacity).toBe("0");
  });
});
