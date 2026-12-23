"use strict";

const assert = require("node:assert/strict");

const {mock_esm, zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

mock_esm("../src/compose_ui");
mock_esm("../src/resize");
mock_esm("../src/sidebar_ui");

const panel_resize = zrequire("panel_resize");

run_test("clamp_size", () => {
    // There is room for the full range of sizes in a wide window.
    assert.equal(panel_resize.clamp_size("left", 20, 120), 20);
    assert.equal(panel_resize.clamp_size("left", 5, 120), 13);
    assert.equal(panel_resize.clamp_size("left", 90, 120), 28);
    assert.equal(panel_resize.clamp_size("right", 5, 120), 16);
    assert.equal(panel_resize.clamp_size("right", 90, 120), 30);

    // A panel takes at most 30% of a narrower window, but never less
    // than its smallest size.
    assert.equal(panel_resize.clamp_size("left", 28, 80), 24);
    assert.equal(panel_resize.clamp_size("left", 28, 30), 13);
});
