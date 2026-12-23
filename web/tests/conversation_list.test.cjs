"use strict";

const assert = require("node:assert/strict");

const {JSDOM} = require("jsdom");

const {make_realm} = require("./lib/example_realm.cjs");
const {make_stream} = require("./lib/example_stream.cjs");
const {make_user} = require("./lib/example_user.cjs");
const {make_message_list} = require("./lib/message_list.cjs");
const {mock_esm, set_global, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

set_global("DOMParser", new JSDOM("").window.DOMParser);

const message_store = mock_esm("../src/message_store");
const recent_view_data = mock_esm("../src/recent_view_data");
const unread = mock_esm("../src/unread", {
    num_unread_for_user_ids_string: () => 0,
    num_unread_for_topic: () => 0,
});
const user_topics = mock_esm("../src/user_topics", {
    is_topic_visible_in_home: () => true,
});
mock_esm("../src/timerender", {
    stringify_time: () => "10:30 AM",
    render_now: () => ({time_str: "Yesterday"}),
});

const conversation_list = zrequire("conversation_list");
const message_lists = zrequire("message_lists");
const muted_users = zrequire("muted_users");
const people = zrequire("people");
const {set_current_user, set_realm} = zrequire("state_data");
const stream_data = zrequire("stream_data");
const typing_data = zrequire("typing_data");
const {initialize_user_settings} = zrequire("user_settings");

const me = make_user({email: "me@example.com", user_id: 1, full_name: "Me Myself"});
const alice = make_user({email: "alice@example.com", user_id: 2, full_name: "Alice"});
const bob = make_user({email: "bob@example.com", user_id: 3, full_name: "Bob"});

set_realm(make_realm({realm_empty_topic_display_name: "general chat"}));
set_current_user(me);
initialize_user_settings({user_settings: {}});
for (const user of [me, alice, bob]) {
    people.add_active_user(user, "server_events");
}
people.initialize_current_user(me.user_id);

const design = make_stream({stream_id: 10, name: "design", subscribed: true, color: "#e79ab5"});
const social = make_stream({stream_id: 11, name: "social", subscribed: false});
stream_data.add_sub_for_tests(design);
stream_data.add_sub_for_tests(social);

const now = Math.floor(Date.now() / 1000);
const long_ago = now - 3 * 24 * 60 * 60;

function direct_message(id, sender, to_user_ids, content, timestamp = now) {
    return {
        id,
        type: "private",
        sender_id: sender.user_id,
        sent_by_me: sender === me,
        to_user_ids,
        content,
        timestamp,
    };
}

function channel_message(id, sender, stream_id, topic, content) {
    return {
        id,
        type: "stream",
        sender_id: sender.user_id,
        sent_by_me: sender === me,
        stream_id,
        topic,
        content,
        timestamp: now,
    };
}

function test(label, f) {
    run_test(label, (helpers) => {
        message_lists.set_current(undefined);
        muted_users.set_muted_users([]);
        typing_data.clear_for_testing();
        f({
            ...helpers,
            set_messages(messages) {
                helpers.override(
                    recent_view_data,
                    "get_conversations",
                    () =>
                        new Map(messages.map((message) => [message.id, {last_msg_id: message.id}])),
                );
                helpers.override(message_store, "get", (id) =>
                    messages.find((message) => message.id === id && !message.not_loaded),
                );
            },
        });
    });
}

test("get_text_preview", () => {
    const preview = conversation_list.get_text_preview;
    assert.equal(
        preview("<p>Hello <strong>there</strong></p>\n<p>friend</p>"),
        "Hello there friend",
    );
    assert.equal(
        preview('<p>Nice <span class="emoji emoji-1f44f" title="clap">:clap:</span></p>'),
        "Nice 👏",
    );
    assert.equal(
        preview('<p><span class="emoji emoji-1f1f8-1f1e6">:saudi_arabia:</span></p>'),
        "🇸🇦",
    );
    assert.equal(preview('<p><img alt=":logo:" class="emoji" src="/logo.png"></p>'), ":logo:");
    assert.equal(preview('<p><img src="/photo.png"></p>'), "translated: Attachment");
    assert.equal(preview(`<p>${"a".repeat(500)}</p>`).length, 120);
});

test("direct messages", ({override, set_messages}) => {
    set_messages([
        direct_message(1, alice, "2", "<p>Hi!</p>"),
        direct_message(2, me, "2,3", "<p>Welcome</p>", long_ago),
        direct_message(3, bob, "2,3", "<p>Thanks</p>"),
        {...direct_message(4, bob, "3", "<p>Not fetched yet</p>"), not_loaded: true},
    ]);
    override(unread, "num_unread_for_user_ids_string", (user_ids) => (user_ids === "2" ? 4 : 0));

    const [one_on_one, sent_by_me, group, ...others] = conversation_list.get_rows();
    assert.deepEqual(others, []);

    assert.equal(one_on_one.title, "Alice");
    assert.equal(one_on_one.preview, "Hi!");
    assert.equal(one_on_one.time, "10:30 AM");
    assert.equal(one_on_one.url, "#narrow/dm/2-Alice");
    assert.equal(one_on_one.is_group, false);
    assert.equal(one_on_one.avatar_urls.length, 1);
    assert.equal(one_on_one.user_circle_class, "user-circle-offline");
    assert.equal(one_on_one.has_unreads, true);
    assert.equal(one_on_one.unread_count, 4);

    assert.equal(sent_by_me.preview, "translated: You: Welcome");
    assert.equal(sent_by_me.time, "Yesterday");

    assert.equal(group.title, "Alice, Bob");
    assert.equal(group.preview, "translated: Bob: Thanks");
    assert.equal(group.is_group, true);
    assert.equal(group.avatar_urls.length, 2);
    assert.equal(group.user_circle_class, undefined);
    assert.equal(group.has_unreads, false);
});

test("channel conversations", ({override, set_messages}) => {
    set_messages([
        channel_message(1, alice, design.stream_id, "logo", "<p>New version</p>"),
        channel_message(2, bob, design.stream_id, "", "<p>Hello</p>"),
        channel_message(3, bob, design.stream_id, "muted topic", "<p>Hidden</p>"),
        channel_message(4, bob, social.stream_id, "lunch", "<p>Hidden</p>"),
    ]);
    override(
        user_topics,
        "is_topic_visible_in_home",
        (_stream_id, topic) => topic !== "muted topic",
    );
    override(unread, "num_unread_for_topic", (_stream_id, topic) => (topic === "logo" ? 2 : 0));

    const rows = conversation_list.get_rows();
    assert.deepEqual(
        rows.map((row) => row.title),
        ["logo", "translated: general chat"],
    );
    assert.equal(rows[0].channel_name, "design");
    assert.equal(rows[0].channel_color, "#e79ab5");
    assert.equal(rows[0].preview, "translated: Alice: New version");
    assert.equal(rows[0].unread_count, 2);
    assert.equal(rows[0].is_empty_topic, false);
    assert.equal(rows[1].is_empty_topic, true);
});

test("muted users", ({set_messages}) => {
    set_messages([
        direct_message(1, alice, "2", "<p>Hidden</p>"),
        direct_message(2, alice, "2,3", "<p>Secret</p>"),
    ]);
    muted_users.add_muted_user(alice.user_id);

    const rows = conversation_list.get_rows();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].title, "Bob, translated: Muted user");
    assert.equal(rows[0].preview, "translated: Message from a muted user");
});

test("typing", ({set_messages}) => {
    set_messages([
        direct_message(1, alice, "2", "<p>Hi!</p>"),
        channel_message(2, alice, design.stream_id, "logo", "<p>New version</p>"),
    ]);
    const dm_key = typing_data.get_direct_message_conversation_key([me.user_id, alice.user_id]);
    const topic_key = typing_data.get_topic_key(design.stream_id, "logo");
    typing_data.add_typist(dm_key, alice.user_id);
    typing_data.add_typist(topic_key, alice.user_id);
    typing_data.add_typist(topic_key, bob.user_id);

    const [dm, topic] = conversation_list.get_rows();
    assert.equal(dm.is_typing, true);
    assert.equal(dm.preview, "translated: Alice is typing…");
    assert.equal(topic.preview, "translated: Several people are typing…");

    typing_data.remove_typist(dm_key, alice.user_id);
    assert.equal(conversation_list.get_rows()[0].preview, "Hi!");
});

test("active conversation", ({override, set_messages}) => {
    set_messages([
        direct_message(1, alice, "2", "<p>Hi!</p>"),
        channel_message(2, alice, design.stream_id, "logo", "<p>New version</p>"),
    ]);
    const active_titles = () =>
        conversation_list
            .get_rows()
            .filter((row) => row.is_active)
            .map((row) => row.title);

    assert.deepEqual(active_titles(), []);

    message_lists.set_current(make_message_list([{operator: "dm", operand: [alice.user_id]}]));
    assert.deepEqual(active_titles(), ["Alice"]);

    // The conversation in view is listed even if it would be hidden.
    override(user_topics, "is_topic_visible_in_home", () => false, {unused: false});
    message_lists.set_current(
        make_message_list([
            {operator: "channel", operand: design.stream_id.toString()},
            {operator: "topic", operand: "logo"},
        ]),
    );
    assert.deepEqual(active_titles(), ["logo"]);
});
