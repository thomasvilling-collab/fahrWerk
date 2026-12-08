"use strict";

const release = 10;
const cachePrefix = "fahrwerk-offline-v";
const current = cachePrefix + release;
const root = new URL(self.registration.scope);
const files = ["index.html", "style.css", "app.js", "odometer.js", "vendor/jsQR.js", "manifest.webmanifest",
    "icon-180.png", "icon-192.png", "icon-512.png"];
const resources = new Set(files.map(file => new URL(file, root).href));
const ocrRoot = new URL("vendor/tacho-ocr-7/", root);
const ocrResources = new Set(["tesseract.min.js", "worker.min.js", "eng.traineddata.gz",
    "tesseract-core-lstm.wasm.js", "tesseract-core-simd-lstm.wasm.js", "tesseract-core-relaxedsimd-lstm.wasm.js"]
    .map(file => new URL(file, ocrRoot).href));
const home = new URL("index.html", root).href;

function assetUrl(file)
{
    const url = new URL(file, root);
    url.searchParams.set("v", release);
    return url.href;
}

self.addEventListener("install", event =>
{
    event.waitUntil((async () =>
    {
        const assets = await Promise.all(files.map(async file =>
        {
            const url = assetUrl(file);
            const response = await fetch(url, {cache: "no-store"});
            if (!response.ok)
            {
                throw new Error("FahrWerk-Datei fehlt: " + file);
            }
            const marker = {
                "index.html": '<meta name="fahrwerk-release" content="' + release + '">',
                "app.js": "fahrwerk-release: " + release + "\n",
                "odometer.js": "fahrwerk-release: " + release + "\n",
                "style.css": "fahrwerk-release: " + release + "\n",
                "manifest.webmanifest": "icon-192.png?v=" + release + '"'
            }[file];
            if (marker && !(await response.clone().text()).replace(/\r\n/g, "\n").includes(marker))
            {
                throw new Error("FahrWerk-Datei gehört zu einer anderen Version: " + file);
            }
            return [url, response];
        }));
        const cache = await caches.open(current);
        await Promise.all(assets.map(([url, response]) => cache.put(url, response)));
        await cache.addAll([...ocrResources].map(url => new Request(url, {cache: "reload"})));
    })());
});

self.addEventListener("activate", event =>
{
    event.waitUntil((async () =>
    {
        const names = await caches.keys();
        const obsolete = names.filter(name =>
            (name === "fahrwerk-offline-1.0.0" && release > 2) ||
            (name.startsWith(cachePrefix) && Number(name.slice(cachePrefix.length)) < release - 1));
        await Promise.all(obsolete.map(name => caches.delete(name)));
        await self.clients.claim();
    })());
});

self.addEventListener("message", event =>
{
    if (event.data === "release")
    {
        event.ports[0]?.postMessage(release);
    }
    // The original 1.0.0 app sends a plain activation message.
    if (event.data === "activate" || event.data?.activate === release)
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
            await cache.match(assetUrl("index.html")) || fetch(event.request)));
    }
    else if (resources.has(url.origin + url.pathname) && /^\d+$/.test(url.searchParams.get("v") ?? ""))
    {
        const version = url.searchParams.get("v");
        event.respondWith(caches.match(event.request, {cacheName: cachePrefix + version}).then(response =>
            response || fetch(event.request)));
    }
    else if (ocrResources.has(url.href))
    {
        event.respondWith(caches.match(event.request, {cacheName: current}).then(response =>
            response || fetch(event.request)));
    }
});
