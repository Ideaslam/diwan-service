"use strict";

const assert = require("node:assert/strict");

const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");
const {page_params} = require("./lib/zpage_params.cjs");

page_params.product_name = "Diwan";
page_params.product_name_arabic = "ديوان";
page_params.request_language = "ar";
page_params.translation_data = {
    "Welcome to Zulip, {name}!": "مرحبًا بك في Zulip يا {name}!",
    "About Zulip": "حول زوليب",
};

const {$t, $t_html, product_name} = zrequire("i18n");

run_test("name in the user's language", () => {
    assert.equal(product_name, "ديوان");
});

run_test("translated messages", () => {
    assert.equal($t({id: "About Zulip", defaultMessage: "About Zulip"}), "حول ديوان");
});

run_test("messages without a translation keep the Latin name", () => {
    assert.equal(
        $t({
            id: "Zulip needs your permission.",
            defaultMessage: "Zulip needs your permission.",
        }),
        "Diwan needs your permission.",
    );
});

run_test("names chosen by users are left alone", () => {
    const message = {
        id: "Welcome to Zulip, {name}!",
        defaultMessage: "Welcome to Zulip, {name}!",
    };
    assert.equal($t(message, {name: "Zulip fan"}), "مرحبًا بك في ديوان يا Zulip fan!");
    assert.equal(
        $t_html(
            {id: "{name} joined Zulip", defaultMessage: "{name} joined Zulip"},
            {name: "Zulip <b>"},
        ),
        "Zulip &lt;b&gt; joined Diwan",
    );
});
