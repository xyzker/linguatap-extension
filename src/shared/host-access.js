/*
 * Checks and re-requests LinguaTap's host permission for Youdao.
 *
 * Chrome lets users set an extension's "Site access" to "On click", which withholds the
 * manifest host permissions. Requests from the service worker and offscreen document then
 * follow normal CORS rules and fail because dict.youdao.com sends no Access-Control-Allow-Origin
 * header. These helpers let the worker report the real problem and let the popup ask for the
 * permission back from a user click.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LinguaTap = Object.assign(root.LinguaTap || {}, factory());
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var YOUDAO_HOST_PATTERN = 'https://dict.youdao.com/*';

  function permissionsApi() {
    try {
      if (typeof chrome === 'undefined' || !chrome.permissions) return null;
      return chrome.permissions;
    } catch (_error) {
      return null;
    }
  }

  /** True when dict.youdao.com can be fetched without CORS, or when the API is unavailable. */
  async function hasYoudaoHostAccess() {
    var permissions = permissionsApi();
    if (!permissions || typeof permissions.contains !== 'function') return true;
    try {
      return Boolean(await permissions.contains({ origins: [YOUDAO_HOST_PATTERN] }));
    } catch (_error) {
      return true;
    }
  }

  /** Must be called from a user gesture, such as the popup button's click handler. */
  async function requestYoudaoHostAccess() {
    var permissions = permissionsApi();
    if (!permissions || typeof permissions.request !== 'function') return false;
    try {
      return Boolean(await permissions.request({ origins: [YOUDAO_HOST_PATTERN] }));
    } catch (_error) {
      return false;
    }
  }

  return {
    YOUDAO_HOST_PATTERN: YOUDAO_HOST_PATTERN,
    hasYoudaoHostAccess: hasYoudaoHostAccess,
    requestYoudaoHostAccess: requestYoudaoHostAccess
  };
});
