import {$} from "jquery";
import assert from "minimalistic-assert";
import * as z from "zod/mini";

import * as compose_ui from "./compose_ui.ts";
import {localstorage} from "./localstorage.ts";
import * as resize from "./resize.ts";
import * as sidebar_ui from "./sidebar_ui.ts";
import * as util from "./util.ts";

// Lets the user drag the edges of the panels beside the chat. Sizes are
// in em, so that they follow the user's font size, and are remembered
// for each device.
type Panel = {
    handle_id: string;
    css_variable: string;
    storage_key: string;
    default_size: number;
    min_size: number;
    max_size: number;
    // Whether the panel grows as the pointer moves right or left.
    direction: 1 | -1;
};

type PanelName = "left" | "right";

const panels: Record<PanelName, Panel> = {
    left: {
        handle_id: "left-panel-resize-handle",
        css_variable: "--diwan-left-panel-size",
        storage_key: "left_panel_size",
        default_size: 17,
        min_size: 13,
        max_size: 28,
        direction: 1,
    },
    right: {
        handle_id: "right-panel-resize-handle",
        css_variable: "--diwan-right-panel-size",
        storage_key: "right_panel_size",
        default_size: 19,
        min_size: 16,
        max_size: 30,
        direction: -1,
    },
};

// Always leave most of the window to the chat.
const MAX_WINDOW_FRACTION = 0.3;
const KEYBOARD_STEP = 1;

const saved_size_schema = z.number();

let drag: {panel_name: PanelName; start_x: number; start_size: number} | undefined;
let pending_frame: number | undefined;

export function clamp_size(panel_name: PanelName, size: number, window_size: number): number {
    const {min_size, max_size} = panels[panel_name];
    const max_for_window = Math.min(max_size, window_size * MAX_WINDOW_FRACTION);
    return Math.max(min_size, Math.min(size, max_for_window));
}

function get_font_size(): number {
    return Number.parseFloat($("body").css("font-size"));
}

function get_saved_size(panel_name: PanelName): number {
    const {storage_key, default_size} = panels[panel_name];
    const saved_size = saved_size_schema.safeParse(localstorage().get(storage_key));
    return saved_size.success ? saved_size.data : default_size;
}

function get_handle(panel_name: PanelName): JQuery {
    return $(`#${CSS.escape(panels[panel_name].handle_id)}`);
}

function get_current_size(panel_name: PanelName): number {
    return clamp_size(
        panel_name,
        get_saved_size(panel_name),
        window.innerWidth / get_font_size(),
    );
}

function apply_size(panel_name: PanelName, size: number): void {
    const {css_variable} = panels[panel_name];
    $(":root").css(css_variable, `${size}em`);
    get_handle(panel_name).attr("aria-valuenow", Math.round(size));
}

function set_size(panel_name: PanelName, size: number): number {
    const clamped_size = clamp_size(panel_name, size, window.innerWidth / get_font_size());
    sidebar_ui.run_preserving_selected_row_offset(() => {
        apply_size(panel_name, clamped_size);
    });
    return clamped_size;
}

function finish_resize(panel_name: PanelName, size: number): void {
    localstorage().set(panels[panel_name].storage_key, size);
    compose_ui.maybe_show_scrolling_formatting_buttons("#message-formatting-controls-container");
    resize.resize_page_components();
    resize.update_recent_view(true);
}

function get_dragged_size(client_x: number): number {
    assert(drag !== undefined);
    const {direction} = panels[drag.panel_name];
    return drag.start_size + (direction * (client_x - drag.start_x)) / get_font_size();
}

function start_drag(panel_name: PanelName, handle: HTMLElement, e: PointerEvent): void {
    if (e.button !== 0) {
        return;
    }
    e.preventDefault();
    drag = {
        panel_name,
        start_x: e.clientX,
        start_size: get_current_size(panel_name),
    };
    handle.setPointerCapture(e.pointerId);
    $("body").addClass("resizing-panel");
}

function continue_drag(e: PointerEvent): void {
    if (drag === undefined || pending_frame !== undefined) {
        return;
    }
    const {panel_name} = drag;
    pending_frame = requestAnimationFrame(() => {
        pending_frame = undefined;
        if (drag !== undefined) {
            set_size(panel_name, get_dragged_size(e.clientX));
        }
    });
}

function end_drag(e: PointerEvent): void {
    if (drag === undefined) {
        return;
    }
    const {panel_name, start_x} = drag;
    // A plain click must not store the size that the window allows now.
    if (e.clientX !== start_x) {
        finish_resize(panel_name, set_size(panel_name, get_dragged_size(e.clientX)));
    }
    drag = undefined;
    $("body").removeClass("resizing-panel");
}

function handle_keydown(panel_name: PanelName, e: KeyboardEvent): void {
    const {direction, min_size, max_size} = panels[panel_name];
    let size = get_current_size(panel_name);
    switch (e.key) {
        case "ArrowRight":
            size += direction * KEYBOARD_STEP;
            break;
        case "ArrowLeft":
            size -= direction * KEYBOARD_STEP;
            break;
        case "Home":
            size = min_size;
            break;
        case "End":
            size = max_size;
            break;
        default:
            return;
    }
    e.preventDefault();
    e.stopPropagation();
    finish_resize(panel_name, set_size(panel_name, size));
}

function initialize_panel(panel_name: PanelName): void {
    const $handle = get_handle(panel_name);
    const {default_size, min_size, max_size} = panels[panel_name];
    $handle.attr({"aria-valuemin": min_size, "aria-valuemax": max_size});
    apply_size(panel_name, get_saved_size(panel_name));

    const handle = util.the($handle);
    handle.addEventListener("pointerdown", (e) => {
        start_drag(panel_name, handle, e);
    });
    handle.addEventListener("pointermove", continue_drag);
    handle.addEventListener("pointerup", end_drag);
    handle.addEventListener("pointercancel", end_drag);
    handle.addEventListener("dblclick", () => {
        finish_resize(panel_name, set_size(panel_name, default_size));
    });
    handle.addEventListener("keydown", (e) => {
        handle_keydown(panel_name, e);
    });
}

export function initialize(): void {
    initialize_panel("left");
    initialize_panel("right");
}
