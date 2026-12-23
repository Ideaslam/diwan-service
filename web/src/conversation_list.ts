import {$} from "jquery";
import assert from "minimalistic-assert";
import * as z from "zod/mini";

import render_conversation_list from "../templates/conversation_list.hbs";

import * as buddy_data from "./buddy_data.ts";
import * as hash_util from "./hash_util.ts";
import {$t} from "./i18n.ts";
import {localstorage} from "./localstorage.ts";
import * as message_store from "./message_store.ts";
import type {Message} from "./message_store.ts";
import * as muted_users from "./muted_users.ts";
import * as narrow_state from "./narrow_state.ts";
import * as people from "./people.ts";
import * as recent_view_data from "./recent_view_data.ts";
import * as recent_view_util from "./recent_view_util.ts";
import {current_user} from "./state_data.ts";
import * as stream_data from "./stream_data.ts";
import * as timerender from "./timerender.ts";
import * as typing_data from "./typing_data.ts";
import * as unread from "./unread.ts";
import * as user_topics from "./user_topics.ts";
import * as util from "./util.ts";

// The "Messages" tab of the left sidebar: every recent conversation,
// direct or in a channel, newest first, with a preview of its last
// message.

const MAX_CONVERSATIONS = 150;
const MAX_PREVIEW_LENGTH = 120;
const UPDATE_DELAY_MS = 100;

const tab_schema = z.enum(["messages", "channels"]);
type Tab = z.infer<typeof tab_schema>;
const ls_key = "left_sidebar_tab";

type ConversationRow = {
    key: string;
    url: string;
    is_active: boolean;
    avatar_urls: string[];
    is_group: boolean;
    user_circle_class: string | undefined;
    title: string;
    is_empty_topic: boolean;
    channel_name: string | undefined;
    channel_color: string | undefined;
    preview: string;
    is_typing: boolean;
    time: string;
    has_unreads: boolean;
    unread_count: number;
};

const preview_cache = new Map<number, {content: string; preview: string}>();
let last_rendered_html: string | undefined;
let update_timer: ReturnType<typeof setTimeout> | undefined;
let on_update: (() => void) | undefined;

export function get_text_preview(html: string): string {
    // An inert document, so that nothing in the message is loaded or run.
    const body = new DOMParser().parseFromString(html, "text/html").body;
    for (const emoji of body.querySelectorAll(":scope span.emoji")) {
        const codepoints = /\bemoji-([\da-f]+(?:-[\da-f]+)*)\b/.exec(emoji.className)?.[1];
        if (codepoints !== undefined) {
            emoji.textContent = String.fromCodePoint(
                ...codepoints.split("-").map((codepoint) => Number.parseInt(codepoint, 16)),
            );
        }
    }
    for (const formula of body.querySelectorAll(
        ":scope .katex-mathml annotation, :scope .katex-html",
    )) {
        formula.remove();
    }
    for (const emoji of body.querySelectorAll(":scope img.emoji")) {
        emoji.replaceWith(emoji.getAttribute("alt") ?? "");
    }
    const text = body.textContent.replaceAll(/\s+/g, " ").trim();
    if (text === "") {
        return $t({defaultMessage: "Attachment"});
    }
    return text.slice(0, MAX_PREVIEW_LENGTH);
}

function get_message_preview(message: Message): string {
    if (muted_users.is_user_muted(message.sender_id)) {
        return $t({defaultMessage: "Message from a muted user"});
    }

    let cached = preview_cache.get(message.id);
    if (cached?.content !== message.content) {
        cached = {content: message.content, preview: get_text_preview(message.content)};
        preview_cache.set(message.id, cached);
    }

    if (message.sent_by_me) {
        return $t({defaultMessage: "You: {message}"}, {message: cached.preview});
    }
    if (message.type === "stream" || message.to_user_ids.includes(",")) {
        const sender_name = people.get_full_name(message.sender_id);
        return $t(
            {defaultMessage: "{sender_name}: {message}"},
            {sender_name, message: cached.preview},
        );
    }
    return cached.preview;
}

function get_typing_text(typist_ids: number[]): string | undefined {
    const typists = typist_ids.filter((user_id) => !muted_users.is_user_muted(user_id));
    if (typists[0] === undefined) {
        return undefined;
    }
    if (typists.length > 1) {
        return $t({defaultMessage: "Several people are typing…"});
    }
    return $t(
        {defaultMessage: "{full_name} is typing…"},
        {full_name: people.get_full_name(typists[0])},
    );
}

function get_time(message: Message): string {
    const date = new Date(message.timestamp * 1000);
    const today = new Date();
    if (date.toDateString() === today.toDateString()) {
        return timerender.stringify_time(date);
    }
    return timerender.render_now(date, today).time_str;
}

export function get_active_key(): string | undefined {
    const filter = narrow_state.filter();
    if (filter === undefined) {
        return undefined;
    }
    const stream_id = narrow_state.stream_id(filter);
    const topic = narrow_state.topic(filter);
    if (stream_id !== undefined && topic !== undefined) {
        return recent_view_util.get_topic_key(stream_id, topic);
    }
    return narrow_state.pm_ids_string(filter);
}

function should_hide(message: Message): boolean {
    if (message.type === "private") {
        return people
            .split_to_ints(message.to_user_ids)
            .every((user_id) => muted_users.is_user_muted(user_id));
    }
    return (
        !stream_data.is_subscribed(message.stream_id) ||
        !user_topics.is_topic_visible_in_home(message.stream_id, message.topic)
    );
}

function get_direct_message_row(
    key: string,
    message: Message & {type: "private"},
    is_active: boolean,
): ConversationRow {
    const unread_count = unread.num_unread_for_user_ids_string(message.to_user_ids);
    const user_ids = people.user_ids_string_to_ids_array(message.to_user_ids);
    const typing_text = get_typing_text(
        typing_data.get_group_typists([...new Set([...user_ids, current_user.user_id])]),
    );
    return {
        key,
        url: hash_util.pm_with_url(message.to_user_ids),
        is_active,
        avatar_urls: user_ids
            .slice(0, 2)
            .map((user_id) => people.small_avatar_url_for_user_id(user_id)),
        is_group: user_ids.length > 1,
        user_circle_class:
            user_ids.length === 1
                ? buddy_data.get_user_circle_class(
                      user_ids[0]!,
                      !people.is_active_user_or_system_bot(user_ids[0]!),
                  )
                : undefined,
        title: people.format_recipients(message.to_user_ids, "narrow"),
        is_empty_topic: false,
        channel_name: undefined,
        channel_color: undefined,
        preview: typing_text ?? get_message_preview(message),
        is_typing: typing_text !== undefined,
        time: get_time(message),
        has_unreads: unread_count > 0,
        unread_count,
    };
}

function get_topic_row(
    key: string,
    message: Message & {type: "stream"},
    is_active: boolean,
): ConversationRow {
    const unread_count = unread.num_unread_for_topic(message.stream_id, message.topic);
    const typing_text = get_typing_text(
        typing_data.get_topic_typists(message.stream_id, message.topic),
    );
    return {
        key,
        url: hash_util.by_stream_topic_url(message.stream_id, message.topic),
        is_active,
        avatar_urls: [people.small_avatar_url_for_user_id(message.sender_id)],
        is_group: false,
        user_circle_class: undefined,
        title: util.get_final_topic_display_name(message.topic),
        is_empty_topic: message.topic === "",
        channel_name: stream_data.get_stream_name_from_id(message.stream_id),
        channel_color: stream_data.get_color(message.stream_id),
        preview: typing_text ?? get_message_preview(message),
        is_typing: typing_text !== undefined,
        time: get_time(message),
        has_unreads: unread_count > 0,
        unread_count,
    };
}

export function get_rows(): ConversationRow[] {
    const active_key = get_active_key();
    const rows: ConversationRow[] = [];
    for (const conversation of recent_view_data.get_conversations().values()) {
        if (rows.length === MAX_CONVERSATIONS) {
            break;
        }
        const message = message_store.get(conversation.last_msg_id);
        if (message === undefined) {
            continue;
        }
        const key = recent_view_util.get_key_from_message(message);
        const is_active = key === active_key;
        if (!is_active && should_hide(message)) {
            continue;
        }
        rows.push(
            message.type === "private"
                ? get_direct_message_row(key, message, is_active)
                : get_topic_row(key, message, is_active),
        );
    }
    return rows;
}

export function update(): void {
    const $list = $("#conversation-list");
    if ($list.length === 0) {
        return;
    }

    const html = render_conversation_list({conversations: get_rows()});
    if (html !== last_rendered_html) {
        last_rendered_html = html;
        const focused_key = $list.find(".conversation-row:focus").attr("data-conversation-key");
        $list.html(html);
        if (focused_key !== undefined) {
            $list
                .find(`.conversation-row[data-conversation-key="${CSS.escape(focused_key)}"]`)
                .trigger("focus");
        }
    }
    on_update?.();
}

// Many events affect the list, often several at once, so updates are
// batched rather than run for each event.
export function schedule_update(): void {
    if (on_update === undefined || update_timer !== undefined) {
        return;
    }
    update_timer = setTimeout(() => {
        update_timer = undefined;
        update();
    }, UPDATE_DELAY_MS);
}

export function show_tab(tab: Tab): void {
    $("#left-sidebar").toggleClass("showing-channels-tab", tab === "channels");
    for (const button of $(".left-sidebar-tab")) {
        $(button).attr("aria-selected", String($(button).attr("data-tab") === tab));
    }
    localstorage().set(ls_key, tab);
}

function move_focus(offset: number): void {
    const $rows = $("#conversation-list .conversation-row");
    const index = $rows.index($rows.filter(":focus"));
    $rows.eq(Math.min(Math.max(index + offset, 0), $rows.length - 1)).trigger("focus");
}

export function initialize(opts: {on_update: () => void}): void {
    on_update = opts.on_update;

    const saved_tab = tab_schema.safeParse(localstorage().get(ls_key));
    show_tab(saved_tab.success ? saved_tab.data : "messages");

    $("body").on("click", ".left-sidebar-tab", function (this: HTMLElement) {
        const tab = tab_schema.parse($(this).attr("data-tab"));
        show_tab(tab);
    });

    $("body").on("keydown", ".conversation-row", (e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            e.stopPropagation();
            move_focus(e.key === "ArrowDown" ? 1 : -1);
        } else if (e.key === "Enter") {
            // Leave opening the conversation to the link itself.
            e.stopPropagation();
        }
    });

    assert($("#conversation-list").length > 0);
    schedule_update();
}
