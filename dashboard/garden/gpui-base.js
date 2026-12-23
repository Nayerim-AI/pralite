// Pralite × Code Garden: stand-in for Herdr's `gpui-base` flex helpers.
import { div } from "./gpui-kit.js";

export const h_flex = () => div().flex().set("flexDirection", "row").items_center();
export const v_flex = () => div().flex().set("flexDirection", "column");
