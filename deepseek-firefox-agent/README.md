# DeepSeek Firefox Browser Agent — v1.3.0

A Firefox sidebar assistant powered by the DeepSeek Chat Completions API.

## What's new in v1.3.0
- **`mouse_control` tool + visible virtual cursor:** Renders an on-page orange pointer and click ripple overlay while dispatching realistic `PointerEvent` and `MouseEvent` sequences (`pointerover`/`mouseover`, `pointerenter`/`mouseenter`, `pointermove`, `pointerdown`/`mousedown`, `pointerup`/`mouseup`, `click`, `dblclick`, `contextmenu`, `wheel`, and `drag`).
- **Coordinate & selector targeting:** Supports targeting either viewport `{x, y}` coordinates or any CSS `selector` (with optional `offsetX` / `offsetY`).
- **Spatial awareness in `inspect_elements` & `read_current_page`:** Returns `viewport` dimensions, current `cursor` position, and each inspected element's `center: {x, y}` coordinates alongside its bounding `rect`.
- **Approval gate integration:** `move`, `hover`, and `wheel` run automatically, while high-risk `click`, `double_click`, `right_click`, or `drag` targets are hit-tested and routed through the Approve / Deny prompt.
