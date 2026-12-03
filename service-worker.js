"use strict";

const current = "fahrwerk-offline-1.0.0";
const root = new URL(self.registration.scope);
const files = ["index.html", "style.css", "app.js", "vendor/jsQR.js", "manifest.webmanifest",
    "icon-180.png", "icon-192.png", "icon-512.png"];
const resources = new Set(files.map(file => new URL(file, root).href));
const home = new URL("index.html", root).href;

self.addEventListener("install", event =>
{
    event.waitUntil((async () =>
    {
        const cache = await caches.open(current);
        await cache.addAll(files.map(file => new Request(new URL(file, root), {cache: "reload"})));
    })());
});

self.addEventListener("activate", event =>
{
    event.waitUntil((async () =>
    {
        const names = await caches.keys();
        await Promise.all(names.filter(name => name.startsWith("fahrwerk-offline-") && name !== current)
            .map(name => caches.delete(name)));
        await self.clients.claim();
    })());
});

self.addEventListener("message", event =>
{
    if (event.data === "activate")
    {
        event.waitUntil(self.skipWaiting());
    }
});

self.addEventListener("fetch", event =>
{
    if (event.request.method !== "GET")
    {
        return;
    }
    const url = new URL(event.request.url);
    if (event.request.mode === "navigate" &&
        (url.pathname === root.pathname || url.pathname === new URL(home).pathname) &&
        url.origin === root.origin)
    {
        event.respondWith(caches.open(current).then(async cache =>
            await cache.match(home) || fetch(event.request)));
    }
    else if (resources.has(event.request.url))
    {
        event.respondWith(caches.open(current).then(async cache =>
            await cache.match(event.request) || fetch(event.request)));
    }
});
