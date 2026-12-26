import { FLEET } from "../../functions/_lib/fleet";

function secureUrl(value: unknown) {
    if (typeof value !== "string" || !URL.canParse(value)) return;
    const url = new URL(value);
    if (url.protocol === "https:") return url.href;
}
async function read(path: string) {
    try {
        const response = await fetch(path, { signal: AbortSignal.timeout(8000) });
        if (response.ok && response.headers.get("content-type")?.includes("application/json"))
            return (await response.json()) as Record<string, unknown>;
    } catch {
        // These feeds are optional. Keep the last rendered content on outages.
    }
}

async function plane() {
    const info = await read("/api/plane");
    const src = secureUrl(info?.src);
    const href = secureUrl(info?.link);
    if (!src || !href || typeof info?.reg !== "string" || typeof info.by !== "string" || !info.by)
        return;
    const image = new Image();
    image.src = src;
    const aircraft = FLEET.find((entry) => entry.reg === info.reg);
    image.alt = aircraft
        ? `${aircraft.model} · ${info.reg}`
        : typeof info.alt === "string"
          ? info.alt
          : info.reg;
    try {
        await image.decode();
    } catch {
        return;
    }
    // Decode once and commit the photograph, caption and credit together.
    const card = document.querySelector<HTMLImageElement>(".aviation img")!;
    const credit = document.querySelector<HTMLAnchorElement>("#credit")!;
    if (card.src !== src) {
        card.src = src;
        const viewer = document.querySelector<HTMLDialogElement>("#aviation")!;
        viewer.style.setProperty("--photo-ratio", String(image.naturalWidth / image.naturalHeight));
        viewer.querySelector("img")!.replaceWith(image);
        if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
            card.animate([{ opacity: 0.8 }, { opacity: 1 }], { duration: 220, easing: "ease-out" });
    }
    document.querySelector<HTMLElement>("#aviation-title")!.textContent =
        aircraft?.model ?? "aviation";
    document.querySelector<HTMLElement>("#plane-label")!.hidden = false;
    credit.href = href;
    credit.textContent = `plane of the day · ${info.reg} · ${info.by}`;
    return true;
}

function since(timestamp: number) {
    const minutes = Math.floor((Date.now() - timestamp) / 60000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes}m ago`;
    return minutes < 1440
        ? `${Math.floor(minutes / 60)}h ago`
        : `${Math.floor(minutes / 1440)}d ago`;
}
const player = document.querySelector<HTMLAnchorElement>("#listening")!;
const retry = document.querySelector<HTMLButtonElement>("#retry")!;
retry.onclick = listen;
let pending = false;
async function listen() {
    if (document.hidden || pending) return;
    pending = true;
    retry.hidden = true;
    if (!player.hasAttribute("href"))
        player.querySelector(".track span")!.textContent = "checking for a track…";
    const track = await read("/api/listening");
    pending = false;
    if (
        typeof track?.song !== "string" ||
        typeof track.id !== "string" ||
        !/^[a-zA-Z0-9]+$/.test(track.id) ||
        !track.song.trim()
    ) {
        player.dataset.live = "false";
        if (player.hasAttribute("href")) {
            player.querySelector("small")!.textContent = "last played";
        } else {
            retry.hidden = false;
            player.querySelector(".track span")!.textContent = track
                ? "no recent track"
                : "feed unavailable";
        }
        return;
    }
    const cover = player.querySelector("img")!;
    const art = secureUrl(track.art);
    if (!art || art !== cover.src) cover.hidden = true;
    cover.onload = () => (cover.hidden = false);
    cover.onerror = () => (cover.hidden = true);
    if (art && (cover.src !== art || (cover.complete && !cover.naturalWidth))) cover.src = art;
    if (!art) cover.removeAttribute("src");
    player.href = `https://open.spotify.com/track/${encodeURIComponent(track.id)}`;
    player.dataset.live = String(track.live === true);
    player.querySelector("small")!.textContent =
        track.live === true
            ? "listening now"
            : typeof track.t === "number"
              ? "played " + since(track.t)
              : "last played";
    player.querySelector("strong")!.textContent = track.song;
    player.querySelector(".track span")!.textContent =
        typeof track.artist === "string" ? track.artist : "";
    player.title = [track.song, typeof track.artist === "string" ? track.artist : ""]
        .filter(Boolean)
        .join(" · ");
}
void listen();
setInterval(listen, 60000);
document.addEventListener("visibilitychange", listen);
// The fleet rotates at midnight UTC. Refresh long-lived tabs after sleep, too.
const day = 86_400_000;
let shownDay = -1;
let loading = false;
async function refreshPlane() {
    const today = Math.floor(Date.now() / day);
    if (document.hidden || loading || shownDay === today) return;
    loading = true;
    try {
        if (await plane()) shownDay = today;
    } finally {
        loading = false;
    }
}
void refreshPlane();
setInterval(refreshPlane, 60_000);
document.addEventListener("visibilitychange", refreshPlane);
window.addEventListener("pageshow", refreshPlane);
