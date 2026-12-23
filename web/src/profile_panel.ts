import {parseISO} from "date-fns";
import {$} from "jquery";
import * as z from "zod/mini";

import render_profile_panel from "../templates/profile_panel.hbs";

import * as browser_history from "./browser_history.ts";
import * as buddy_data from "./buddy_data.ts";
import type {Filter} from "./filter.ts";
import {is_overlay_hash} from "./hash_parser.ts";
import * as hash_util from "./hash_util.ts";
import {$t} from "./i18n.ts";
import {page_params} from "./page_params.ts";
import * as people from "./people.ts";
import type {User} from "./people.ts";
import * as popovers from "./popovers.ts";
import * as sidebar_ui from "./sidebar_ui.ts";
import {realm} from "./state_data.ts";
import * as timerender from "./timerender.ts";
import * as user_profile from "./user_profile.ts";
import * as user_status from "./user_status.ts";

// Shows the profile of one person in the right sidebar, in place of the
// list of users.
let shown_user_id: number | undefined;
let last_rendered_html = "";
// Whether the right sidebar was closed before the profile was opened.
let should_close_sidebar = false;

// Set during initialization, since the user card reaches this module
// through the message view.
let request_presence: (user_id: number, on_presence_updated: () => void) => void;
let toggle_user_menu: (reference: HTMLElement, user: User) => void;

const user_field_value_schema = z.array(z.number());

export function is_open(): boolean {
    return $("#right-sidebar").hasClass("showing-profile") && sidebar_ui.is_right_sidebar_visible();
}

type ProfileField = {
    name: string;
    value: string;
    rendered_value?: string | null | undefined;
    link?: string | undefined;
};

export function get_profile_fields(user: User): ProfileField[] {
    const field_types = realm.custom_profile_field_types;
    return realm.custom_profile_fields.flatMap((field) => {
        const data = user_profile.get_custom_profile_field_data(user, field, field_types);
        if (data === undefined) {
            return [];
        }
        const {name, value, rendered_value} = data;
        if (data.is_user_field) {
            const names = user_field_value_schema
                .parse(JSON.parse(value))
                .map((user_id) => people.get_full_name(user_id));
            return [{name, value: names.join(", ")}];
        }
        return [{name, value, rendered_value, link: data.is_link ? value : data.link}];
    });
}

// Presence that the app does not have yet is requested once per profile.
let presence_requested_for: number | undefined;

function get_last_seen(user_id: number): string {
    if (presence_requested_for === user_id) {
        return buddy_data.user_last_seen_time_status(user_id);
    }
    const last_seen = buddy_data.user_last_seen_time_status(user_id, () => {
        presence_requested_for = user_id;
        request_presence(user_id, update);
    });
    return last_seen || $t({defaultMessage: "Loading…"});
}

function render(user: User): string {
    const is_active = people.is_active_user_or_system_bot(user.user_id);
    const status_emoji_info = user_status.get_status_emoji(user.user_id);
    const profile_fields = get_profile_fields(user);
    const show_presence = is_active && !user.is_bot && !realm.realm_presence_disabled;
    return render_profile_panel({
        user_id: user.user_id,
        full_name: user.full_name,
        avatar_url: people.medium_avatar_url_for_person(user),
        user_type: people.get_user_type(user.user_id),
        is_active,
        is_bot: user.is_bot,
        user_circle_class: buddy_data.get_user_circle_class(user.user_id, !is_active),
        show_presence,
        last_seen: show_presence ? get_last_seen(user.user_id) : undefined,
        status_text: user_status.get_status_text(user.user_id),
        status_emoji_info,
        email: user.delivery_email,
        user_time: people.get_user_time(user.user_id),
        date_joined: timerender.get_localized_date_or_time_for_format(
            parseISO(user.date_joined),
            "dayofyear_year",
        ),
        has_profile_fields: profile_fields.length > 0,
        profile_fields,
        direct_message_url: hash_util.pm_with_url(user.user_id.toString()),
    });
}

export function update(): void {
    if (shown_user_id === undefined || !is_open()) {
        return;
    }
    const user = people.maybe_get_user_by_id(shown_user_id, true);
    if (user === undefined) {
        return;
    }
    const html = render(user);
    // Leave the panel alone when nothing changed, to keep its scroll
    // position and keyboard focus.
    if (html !== last_rendered_html) {
        last_rendered_html = html;
        $("#profile-panel").html(html);
    }
}

function can_show(user: User | undefined): user is User {
    return (
        user !== undefined &&
        // The right sidebar is not part of the spectator view.
        !page_params.is_spectator &&
        !user.is_inaccessible_user &&
        !user.is_deleted &&
        !user.is_missing_server_data
    );
}

export function open(user_id: number): void {
    const user = people.maybe_get_user_by_id(user_id, true);
    if (!can_show(user)) {
        return;
    }
    if (!is_open()) {
        should_close_sidebar = !sidebar_ui.is_right_sidebar_visible();
        sidebar_ui.run_preserving_selected_row_offset(() => {
            sidebar_ui.show_userlist_sidebar();
        });
        $("#right-sidebar").addClass("showing-profile");
    }
    shown_user_id = user_id;
    update();
}

export function close(): void {
    $("#right-sidebar").removeClass("showing-profile");
    if (should_close_sidebar) {
        sidebar_ui.run_preserving_selected_row_offset(() => {
            sidebar_ui.close_right_sidebar();
        });
    }
}

// While a profile is open, it follows the direct messages in view.
export function handle_narrow_activated(filter: Filter): void {
    const user_ids = filter.terms_with_operator("dm")[0]?.operand;
    if (user_ids?.length === 1 && is_open()) {
        open(user_ids[0]!);
    }
}

function get_user_id($elem: JQuery): number {
    return Number.parseInt($elem.attr("data-user-id")!, 10);
}

export function initialize(params: {
    request_presence: typeof request_presence;
    toggle_user_menu: typeof toggle_user_menu;
}): void {
    request_presence = params.request_presence;
    toggle_user_menu = params.toggle_user_menu;

    $("body").on("click", ".chat-header-profile-button", function (this: HTMLElement, e) {
        e.stopPropagation();
        const user_id = get_user_id($(this));
        if (is_open() && shown_user_id === user_id) {
            close();
            return;
        }
        open(user_id);
    });

    $("body").on(
        "click",
        ".user-card-popover-actions .view_full_user_profile",
        function (this: HTMLElement, e) {
            e.stopPropagation();
            e.preventDefault();
            const user_id = get_user_id($(this).closest("ul"));
            // The sidebar is out of reach below an overlay, so show the
            // profile as a modal there.
            if (is_overlay_hash(window.location.hash)) {
                user_profile.show_user_profile(user_id);
                return;
            }
            if (!can_show(people.maybe_get_user_by_id(user_id, true))) {
                browser_history.go_to_location(`user/${user_id}`);
                return;
            }
            popovers.hide_all();
            open(user_id);
        },
    );

    $("body").on("click", ".profile-panel-close", (e) => {
        e.stopPropagation();
        close();
        $("#userlist-toggle-button").trigger("focus");
    });

    $("body").on("click", ".profile-panel-menu", function (this: HTMLElement, e) {
        e.stopPropagation();
        toggle_user_menu(this, people.get_by_user_id(get_user_id($(this))));
    });

    $("body").on("click", ".profile-panel-full-profile", function (this: HTMLElement, e) {
        e.stopPropagation();
        browser_history.go_to_location(`user/${get_user_id($(this))}`);
    });
}
