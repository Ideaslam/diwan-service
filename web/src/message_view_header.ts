import {$} from "jquery";
import assert from "minimalistic-assert";
import type * as tippy from "tippy.js";

import render_header_people from "../templates/header_people.hbs";
import render_message_view_header from "../templates/message_view_header.hbs";
import render_user_names_with_loading_state from "../templates/user_names_with_loading_state.hbs";

import * as buddy_data from "./buddy_data.ts";
import {Filter} from "./filter.ts";
import * as hash_util from "./hash_util.ts";
import {$t} from "./i18n.ts";
import * as inbox_util from "./inbox_util.ts";
import * as muted_users from "./muted_users.ts";
import * as narrow_state from "./narrow_state.ts";
import {page_params} from "./page_params.ts";
import * as peer_data from "./peer_data.ts";
import * as people from "./people.ts";
import * as popover_menus from "./popover_menus.ts";
import * as recent_senders from "./recent_senders.ts";
import * as recent_view_util from "./recent_view_util.ts";
import * as rendered_markdown from "./rendered_markdown.ts";
import * as search from "./search.ts";
import {current_user} from "./state_data.ts";
import * as stream_data from "./stream_data.ts";
import type {StreamSubscription} from "./sub_store.ts";
import * as util from "./util.ts";

type ConversationLink = {
    url: string;
    label: string;
    icon: string;
};

type MessageViewHeaderContext = {
    title?: string | undefined;
    title_html?: string | undefined;
    description?: string;
    link?: string;
    rendered_narrow_description?: string;
    is_admin?: boolean;
    stream?: StreamSubscription;
    stream_settings_link?: string;
    is_one_on_one?: boolean;
    profile_user_id?: number;
    avatar_url?: string;
    topic_display_name?: string;
    is_empty_string_topic?: boolean;
    has_conversation_links?: boolean;
    conversation_links?: ConversationLink[];
} & (
    | {
          zulip_icon: string;
      }
    | {
          icon: string | undefined;
      }
);

function dm_narrow_has_loading_full_name(filter: Filter): boolean {
    if (!filter.has_operator("dm")) {
        return false;
    }
    const user_ids = filter.terms_with_operator("dm")[0]!.operand;
    return user_ids.some((user_id) => people.is_display_full_name_loading(user_id));
}

function get_dm_title_html(filter: Filter): string {
    const user_ids = filter.terms_with_operator("dm")[0]!.operand;
    return render_user_names_with_loading_state({
        users: people.get_display_names_with_loading_state(user_ids, (user_id) =>
            Filter.get_dm_title_user_name(user_id),
        ),
        use_long_list_style: true,
    });
}

// Links to the images, files and starred messages of the conversation
// in view.
function get_conversation_links(filter: Filter): ConversationLink[] {
    if (!filter.is_conversation_view()) {
        return [];
    }
    const terms = filter
        .terms()
        .filter((term) => ["channel", "topic", "dm"].includes(term.operator));
    const links = [
        {
            url: hash_util.search_terms_to_hash([...terms, {operator: "has", operand: "image"}]),
            label: $t({defaultMessage: "Images in this conversation"}),
            icon: "mobile-image",
        },
        {
            url: hash_util.search_terms_to_hash([
                ...terms,
                {operator: "has", operand: "attachment"},
            ]),
            label: $t({defaultMessage: "Files in this conversation"}),
            icon: "attachment",
        },
    ];
    if (page_params.is_spectator) {
        return links;
    }
    return [
        {
            url: hash_util.search_terms_to_hash([...terms, {operator: "is", operand: "starred"}]),
            label: $t({defaultMessage: "Starred messages in this conversation"}),
            icon: "star",
        },
        ...links,
    ];
}

function get_dm_recipient_ids(filter: Filter): number[] {
    return filter.terms_with_operator("dm")[0]?.operand ?? [];
}

// The other person, in a conversation of two.
function get_person_context(
    filter: Filter,
): Pick<MessageViewHeaderContext, "is_one_on_one" | "profile_user_id" | "avatar_url"> {
    const user_ids = get_dm_recipient_ids(filter);
    if (user_ids.length !== 1 || !people.is_valid_user_ids(user_ids)) {
        return {};
    }
    return {
        is_one_on_one: true,
        profile_user_id: user_ids[0]!,
        avatar_url: people.small_avatar_url_for_user_id(user_ids[0]!),
    };
}

function get_topic_context(
    filter: Filter,
): Pick<MessageViewHeaderContext, "topic_display_name" | "is_empty_string_topic"> {
    const topic = filter.terms_with_operator("topic")[0]?.operand;
    if (topic === undefined) {
        return {};
    }
    return {
        topic_display_name: util.get_final_topic_display_name(topic),
        is_empty_string_topic: topic === "",
    };
}

const MAX_HEADER_AVATARS = 3;

function get_people_in_view(filter: Filter): {user_ids: number[]; count: number} | undefined {
    const dm_user_ids = get_dm_recipient_ids(filter);
    if (dm_user_ids.length > 1 && people.is_valid_user_ids(dm_user_ids)) {
        // The recipients do not include the current user.
        return {user_ids: dm_user_ids, count: dm_user_ids.length + 1};
    }

    const channel_term = filter.terms_with_operator("channel")[0];
    if (channel_term === undefined) {
        return undefined;
    }
    const sub = stream_data.get_sub_by_id_string(channel_term.operand);
    if (sub === undefined) {
        return undefined;
    }
    const topic = filter.terms_with_operator("topic")[0]?.operand;
    return {
        user_ids:
            topic === undefined
                ? recent_senders.get_channel_recent_senders(sub.stream_id)
                : recent_senders.get_topic_recent_senders(sub.stream_id, topic),
        count: peer_data.get_subscriber_count(sub.stream_id),
    };
}

function update_people(): void {
    const $people = $("#userlist-toggle-button .header-people");
    const filter = narrow_state.filter();
    const people_in_view = filter && get_people_in_view(filter);
    if (people_in_view === undefined) {
        $people.empty();
        return;
    }
    const avatar_urls = people_in_view.user_ids
        .filter((user_id) => !muted_users.is_user_muted(user_id))
        .slice(0, MAX_HEADER_AVATARS)
        .map((user_id) => people.small_avatar_url_for_user_id(user_id));
    $people.html(render_header_people({avatar_urls, count: people_in_view.count}));
}

// Updates the parts of the header that change while a view is open: who
// is in it, and whether the other person is online.
export function update_people_and_status(): void {
    update_people();
    update_status();
}

function update_status(): void {
    const $status = $("#message_view_header .chat-header-status");
    const filter = narrow_state.filter();
    if ($status.length === 0 || filter === undefined) {
        return;
    }
    const user_id = get_dm_recipient_ids(filter)[0];
    if (user_id === undefined) {
        return;
    }
    const person = people.maybe_get_user_by_id(user_id, true);
    if (person === undefined) {
        return;
    }
    if (person.is_bot) {
        $status.text($t({defaultMessage: "Bot"}));
        return;
    }
    const is_deactivated = !people.is_active_user_or_system_bot(user_id);
    const circle_class = buddy_data.get_user_circle_class(user_id, is_deactivated);
    $status
        .text(
            is_deactivated
                ? $t({defaultMessage: "This user has been deactivated"})
                : buddy_data.user_last_seen_time_status(user_id, () => {
                      // The status stays empty until the data is known.
                  }),
        )
        .attr("data-presence", circle_class);
}

function get_message_view_header_context(filter: Filter | undefined): MessageViewHeaderContext {
    if (recent_view_util.is_visible()) {
        return {
            title: $t({defaultMessage: "Recent conversations"}),
            description: $t({defaultMessage: "Overview of ongoing conversations."}),
            zulip_icon: "recent",
            link: "/help/recent-conversations",
        };
    }

    if (inbox_util.is_visible() && !inbox_util.is_channel_view()) {
        return {
            title: $t({defaultMessage: "Inbox"}),
            description: $t({
                defaultMessage: "Overview of your conversations with unread messages.",
            }),
            zulip_icon: "inbox",
            link: "/help/inbox",
        };
    }

    // TODO: If we're not in the recent or inbox view, there should be
    // a message feed with a declared filter in the center pane. But
    // because of an initialization order bug, this function gets
    // called with a filter of `undefined` when loading the web app
    // with, say, inbox as the home view.
    //
    // TODO: Refactor this function to move the inbox/recent cases
    // into the caller, and this function can always get a Filter object.
    //
    // TODO: This ideally doesn't need a special case, we can just use
    // `filter.get_description` for it.
    if (filter === undefined || filter.is_in_home()) {
        let description;
        if (page_params.is_spectator) {
            description = $t({
                defaultMessage: "All your messages.",
            });
        } else {
            description = $t({
                defaultMessage: "All your messages except those in muted channels and topics.",
            });
        }
        return {
            title: $t({defaultMessage: "Combined feed"}),
            description,
            zulip_icon: "all-messages",
            link: "/help/combined-feed",
        };
    }

    const title = filter.get_title();
    const description = filter.get_description()?.description;
    const link = filter.get_description()?.link;
    assert(title !== undefined);
    const conversation_links = get_conversation_links(filter);
    const context = {
        ...filter.add_icon_data({
            title,
            description,
            link,
        }),
        ...get_person_context(filter),
        ...get_topic_context(filter),
        has_conversation_links: conversation_links.length > 0,
        conversation_links,
    };

    if (dm_narrow_has_loading_full_name(filter)) {
        return {
            ...context,
            title: undefined,
            title_html: get_dm_title_html(filter),
        };
    }

    if (filter.has_operator("channel")) {
        const current_stream = stream_data.get_sub_by_id_string(
            filter.terms_with_operator("channel")[0]!.operand,
        );
        if (!current_stream) {
            return {
                ...context,
                rendered_narrow_description: $t({
                    defaultMessage: "This channel does not exist or is private.",
                }),
            };
        }

        // We can now be certain that the narrow
        // involves a stream which exists and
        // the current user can access.
        return {
            ...context,
            is_admin: current_user.is_admin,
            rendered_narrow_description: current_stream.rendered_description,
            stream: current_stream,
            stream_settings_link: hash_util.channels_settings_edit_url(current_stream, "general"),
        };
    }

    return context;
}

export function colorize_message_view_header(): void {
    const current_sub = narrow_state.stream_sub();
    if (!current_sub) {
        return;
    }
    $("#message_view_header .navbar-icon").css("color", current_sub.color);
}

function append_and_display_title_area(context: MessageViewHeaderContext): void {
    const $message_view_header_elem = $("#message_view_header");
    // Close any menu opened from the channel button, since the button is
    // about to be replaced, and the menu's items may no longer apply.
    const channel_button = $message_view_header_elem.find<tippy.ReferenceElement>(
        ".message-header-channel-button",
    )[0];
    popover_menus.hide_current_popover_if_visible(channel_button?._tippy ?? null);
    $message_view_header_elem.html(render_message_view_header(context));
    if (context.stream_settings_link) {
        colorize_message_view_header();
    }
    $message_view_header_elem.removeClass("notdisplayed");
    const $content = $message_view_header_elem.find("span.rendered_markdown");
    if ($content) {
        // Update syntax like stream names, emojis, mentions, timestamps.
        rendered_markdown.update_elements($content);
    }
    update_people_and_status();
}

function build_message_view_header(filter: Filter | undefined): void {
    // This makes sure we don't waste time appending
    // message_view_header on a template where it's never used
    if (filter && !filter.is_common_narrow()) {
        search.open_search_bar_and_close_narrow_description();
        update_people();
    } else {
        const context = get_message_view_header_context(filter);
        append_and_display_title_area(context);
        search.close_search();
    }
}

export function initialize(): void {
    render_title_area();

    const hide_channel_button_width_threshold = 620;
    $("body").on("mouseenter mouseleave", ".narrow_description", function (event) {
        const $view_description_elt = $(this);
        const window_width = $(window).width()!;
        let hover_timeout;

        if (event.type === "mouseenter") {
            if (!$view_description_elt.hasClass("view-description-extended")) {
                const current_width = $view_description_elt.outerWidth();
                // Set fixed width for word-wrap to work
                $view_description_elt.css("width", current_width + "px");
            }
            hover_timeout = setTimeout(() => {
                $view_description_elt.addClass("view-description-extended");
                $(".top-navbar-container").addClass(
                    "top-navbar-container-allow-description-extension",
                );

                if (window_width <= hide_channel_button_width_threshold) {
                    $(".message-header-channel-button").hide();
                    // Let it expand naturally on smaller screens
                    $view_description_elt.css("width", "");
                }
            }, 250);
            $view_description_elt.data("hover_timeout", hover_timeout);
        } else if (event.type === "mouseleave") {
            // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
            hover_timeout = $view_description_elt.data("hover_timeout");
            if (typeof hover_timeout === "number") {
                // Clear any pending hover_timeout to prevent unexpected behavior
                clearTimeout(hover_timeout);
            }
            $view_description_elt.addClass("leaving-extended-view-description");

            // Wait for the reverse animation duration before cleaning up
            setTimeout(() => {
                $view_description_elt.removeClass("view-description-extended");
                $view_description_elt.removeClass("leaving-extended-view-description");
                if (window_width <= hide_channel_button_width_threshold) {
                    $(".message-header-channel-button").show();
                    $view_description_elt.css("width", "");
                } else {
                    // Reset to flexbox-determined width
                    $view_description_elt.css("width", "");
                }
            }, 100);
        }
    });
}

export function render_title_area(): void {
    const filter = narrow_state.filter();
    build_message_view_header(filter);
}

export function handle_users_fetched(user_ids: number[]): void {
    for (const user_id of user_ids) {
        maybe_update_navbar_title_for_user(user_id);
    }
}

// This function checks if "modified_sub" which is the stream whose values
// have been updated is the same as the stream which is currently
// narrowed and rerenders if necessary
export function maybe_rerender_title_area_for_stream(modified_stream_id: number): void {
    const current_stream_id = narrow_state.stream_id();

    if (current_stream_id === modified_stream_id) {
        render_title_area();
    }
}

// The navbar title shows a user's name when narrowed to a DM that
// includes them or to messages sent by them, so we refresh it for a
// rename of such a user.
export function maybe_update_navbar_title_for_user(modified_user_id: number): void {
    const filter = narrow_state.filter();
    if (filter === undefined) {
        return;
    }
    // Only common narrows show a name in the title; others show a search
    // bar and have no title to update.
    if (!filter.is_common_narrow()) {
        return;
    }
    const narrowed_to_dm_with_user = narrow_state.pm_ids_set(filter).has(modified_user_id);
    const sender_id = filter.terms_with_operator("sender")[0]?.operand;
    const narrowed_to_messages_sent_by_user = sender_id === modified_user_id;

    if (narrowed_to_dm_with_user || narrowed_to_messages_sent_by_user) {
        // Update just the title text rather than rebuilding the whole
        // header with render_title_area(), which would close or reset a
        // search bar the user has open to refine the narrow. For these
        // narrows the icon doesn't depend on the modified user.
        const $title = $("#message_view_header .message-header-navbar-title");
        if (dm_narrow_has_loading_full_name(filter)) {
            $title.html(get_dm_title_html(filter));
            return;
        }
        const title = filter.get_title();
        assert(title !== undefined);
        $title.text(title);
    }
}
