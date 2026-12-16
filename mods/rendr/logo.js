// The Rendr icon: three left-aligned lines of different lengths, like a rendered paragraph.
// While Claude works, an amber copy of the lines is revealed top-down and back up (a native
// `.loop` on the clip's height, nothing while hidden): the blocks light one after another,
// like messages arriving. Otherwise the plain icon shows.
import { div, image } from "gpui-kit";

export function shinyLogo(size = 16, working = false) {
  const lit = div().absolute().top(0).left(0).w(size).h(size).overflow_hidden()
    .child(image("mods/rendr/rendr-lines-lit.svg").absolute().top(0).left(0).w(size).h(size));
  return div().relative().w(size).h(size).flex_none()
    .child(image("mods/rendr/rendr-lines.svg").absolute().top(0).left(0).w(size).h(size))
    .when(working, (el) => el.child(lit.loop("height", { from: Math.round(size * 0.1), to: size, period: 2400 })));
}
