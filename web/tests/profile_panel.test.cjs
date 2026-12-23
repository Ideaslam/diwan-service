"use strict";

const assert = require("node:assert/strict");

const {make_realm} = require("./lib/example_realm.cjs");
const {make_user} = require("./lib/example_user.cjs");
const {mock_esm, set_global, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

set_global("document", {});
mock_esm("../src/browser_history");
mock_esm("../src/popovers");
mock_esm("../src/sidebar_ui");
const user_profile = mock_esm("../src/user_profile");

const people = zrequire("people");
const profile_panel = zrequire("profile_panel");
const {set_realm} = zrequire("state_data");

run_test("get_profile_fields", ({override}) => {
    const manager = make_user({user_id: 7, full_name: "Zoe"});
    const user = make_user({user_id: 8, full_name: "Iago"});
    people.add_active_user(manager);
    people.add_active_user(user);

    const fields = {
        1: {name: "Role", value: "Design", rendered_value: "<p>Design</p>"},
        2: {name: "Manager", value: "[7]", is_user_field: true},
        3: {name: "Site", value: "https://example.com", is_link: true},
        4: {name: "GitHub", value: "iago", link: "https://github.com/iago"},
        // This person did not fill in the last field.
        5: undefined,
    };
    set_realm(
        make_realm({
            custom_profile_fields: Object.keys(fields).map((id) => ({id: Number(id)})),
            custom_profile_field_types: {},
        }),
    );
    override(user_profile, "get_custom_profile_field_data", (_user, field) => fields[field.id]);

    assert.deepEqual(profile_panel.get_profile_fields(user), [
        {name: "Role", value: "Design", rendered_value: "<p>Design</p>", link: undefined},
        {name: "Manager", value: "Zoe"},
        {
            name: "Site",
            value: "https://example.com",
            rendered_value: undefined,
            link: "https://example.com",
        },
        {
            name: "GitHub",
            value: "iago",
            rendered_value: undefined,
            link: "https://github.com/iago",
        },
    ]);
});
