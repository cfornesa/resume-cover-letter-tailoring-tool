import assert from "node:assert/strict";
import test from "node:test";
import {
  getLocalStorageErrorKind,
  LocalStorageError,
} from "./indexed-db";

function browserError(name: string, message: string, code?: number): Error {
  return Object.assign(new Error(message), { name, ...(code ? { code } : {}) });
}

test("classifies browser quota failures without exposing browser internals", () => {
  assert.equal(
    getLocalStorageErrorKind(
      browserError("QuotaExceededError", "The quota has been exceeded"),
    ),
    "quota",
  );
  assert.equal(
    getLocalStorageErrorKind(browserError("DOMException", "internal detail", 22)),
    "quota",
  );

  const safeError = new LocalStorageError("quota");
  assert.equal(safeError.message, "Browser storage is full.");
  assert.doesNotMatch(safeError.message, /quota|DOMException|internal detail/i);
});

test("classifies blocked and unavailable storage failures", () => {
  assert.equal(
    getLocalStorageErrorKind(
      browserError("SecurityError", "The operation is blocked by policy"),
    ),
    "blocked",
  );
  assert.equal(
    getLocalStorageErrorKind(
      new Error("IndexedDB is unavailable in this browser."),
    ),
    "unavailable",
  );
  assert.equal(getLocalStorageErrorKind(new Error("unexpected failure")), "temporary");
});