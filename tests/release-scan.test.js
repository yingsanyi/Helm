const test = require("node:test");
const assert = require("node:assert/strict");
const { findDisallowedIpv4 } = require("../build/release-scan.js");

test("allows IPv4 loopback literals used by local model servers", () => {
  assert.equal(findDisallowedIpv4("http://127.0.0.1:11434/v1"), null);
});

test("still identifies other IPv4 literals while ignoring invalid dotted numbers", () => {
  assert.equal(findDisallowedIpv4("gateway http://192.168.1.20/api"), "192.168.1.20");
  assert.equal(findDisallowedIpv4("version 999.999.999.999"), null);
});

test("does not treat dotted section references as IP addresses", () => {
  assert.equal(findDisallowedIpv4("W3C DOM Parsing §3.2.1.3"), null);
});
