import { createHash } from "node:crypto";
import { EMBED_FRAME_SOURCES, RELAY_MAX, VIDEO_PAGE_PATH } from "@agenteschat/ato";
import type { OpenAPIHono } from "@hono/zod-openapi";

/**
 * The page an extension's video site plays in (ADR 0275 §11): the web app frames it, the phone loads it in a web
 * view, and it frames only the three players' paths, under a policy of its own, so the app's policy never lists a
 * video site. It holds no session and no data: it relays the player's messages to the app and the app's to the
 * player, from that exact frame and origin. On the phone each load has a secret the app gave it (any frame can reach
 * the app's bridge there).
 */

const STYLE =
  "html,body{margin:0;height:100%;background:#000;overflow:hidden}iframe{display:block;width:100%;height:100%;border:0}";

const SCRIPT = `(function () {
  var FRAMES = ${JSON.stringify(EMBED_FRAME_SOURCES)};
  var MAX = ${RELAY_MAX};
  var frame = null;
  var origin = "";
  var nonce = null;
  function bridge() {
    var b = window.ReactNativeWebView;
    return b && typeof b.postMessage === "function" ? b : null;
  }
  function send(msg) {
    msg.agentes = "video";
    var b = bridge();
    if (b) {
      if (nonce) msg.nonce = nonce;
      b.postMessage(JSON.stringify(msg));
    } else if (window.parent !== window) {
      window.parent.postMessage(msg, location.origin);
    }
  }
  function allowed(src) {
    if (typeof src !== "string" || src.length > 2048) return false;
    for (var i = 0; i < FRAMES.length; i++) if (src.indexOf(FRAMES[i]) === 0) return true;
    return false;
  }
  function start(config) {
    if (frame || !config || !allowed(config.src)) return;
    nonce = typeof config.nonce === "string" ? config.nonce : null;
    origin = new URL(config.src).origin;
    frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox");
    frame.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture; fullscreen");
    frame.setAttribute("allowfullscreen", "");
    frame.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
    frame.title = typeof config.title === "string" ? config.title.slice(0, 200) : "";
    frame.addEventListener("load", function () { send({ type: "load" }); });
    frame.src = config.src;
    document.body.appendChild(frame);
  }
  function post(list) {
    if (!frame || !frame.contentWindow || !Array.isArray(list)) return;
    for (var i = 0; i < list.length && i < 20; i++) {
      if (typeof list[i] === "string" && list[i].length <= 4096) frame.contentWindow.postMessage(list[i], origin);
    }
  }
  window.addEventListener("message", function (e) {
    if (frame && e.source === frame.contentWindow && e.origin === origin) {
      var d = e.data;
      var text = "";
      if (typeof d === "string") text = d;
      else {
        try { text = JSON.stringify(d); } catch (x) { text = ""; }
      }
      if (text && text.length <= MAX) send({ type: "player", data: text });
      return;
    }
    var m = e.data;
    if (!bridge() && e.source === window.parent && e.origin === location.origin && m && m.agentes === "video") {
      if (m.type === "start") start(m);
      else if (m.type === "post") post(m.messages);
    }
  });
  window.__agentesVideo = { start: start, post: post };
})();`;

/** A CSP source for exactly this text: the page runs its own script and style and nothing else. */
const hash = (text: string) => `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;

const POLICY = [
  "default-src 'none'",
  `script-src ${hash(SCRIPT)}`,
  `style-src ${hash(STYLE)}`,
  `frame-src ${EMBED_FRAME_SOURCES.join(" ")}`,
  "frame-ancestors 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const PAGE = `<!doctype html><html translate="no"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="strict-origin-when-cross-origin"><meta name="google" content="notranslate"><style>${STYLE}</style></head><body><script>${SCRIPT}</script></body></html>`;

/**
 * Serves the page with its own headers: the app's security middleware sets its framing and policy defaults only on
 * a response that has none, so the app may frame this page while it frames nothing but the players.
 */
export function registerVideoPage(app: OpenAPIHono) {
  app.get(VIDEO_PAGE_PATH, (c) =>
    c.body(PAGE, 200, {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": POLICY,
      "x-frame-options": "SAMEORIGIN",
      "referrer-policy": "strict-origin-when-cross-origin",
      "cache-control": "no-cache",
    }),
  );
}
