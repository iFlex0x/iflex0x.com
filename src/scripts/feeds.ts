import { FLEET } from "../../functions/_lib/fleet";

const POLL_MS = 5_000;
const CLIENT_FRESH_MS = 35_000;

function secureUrl(value: unknown) {
    if (typeof value !== "string" || !URL.canParse(value)) return;
    const url = new URL(value);
    if (url.protocol === "https:") return url.href;
}
async function read(path: string, signal?: AbortSignal) {
    try {
        const timeout = AbortSignal.timeout(8000);
        const combined =
            signal && typeof AbortSignal.any === "function"
                ? AbortSignal.any([signal, timeout])
                : timeout;
        const response = await fetch(path, { signal: combined });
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
    const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes}m ago`;
    return minutes < 1440
        ? `${Math.floor(minutes / 60)}h ago`
        : `${Math.floor(minutes / 1440)}d ago`;
}

type ListenTrack = {
    song: string;
    artist: string;
    art: string;
    id: string;
    t: number | null;
    live: boolean;
};

function parseTrack(value: Record<string, unknown>): ListenTrack | null {
    if (
        typeof value.song !== "string" ||
        !value.song.trim() ||
        typeof value.id !== "string" ||
        !/^[a-zA-Z0-9]+$/.test(value.id)
    )
        return null;
    const t =
        typeof value.t === "number" && Number.isFinite(value.t) && value.t > 0 ? value.t : null;
    return {
        song: value.song.trim(),
        artist: typeof value.artist === "string" ? value.artist.trim() : "",
        art: secureUrl(value.art) ?? "",
        id: value.id,
        t,
        live: value.live === true,
    };
}

const player = document.querySelector<HTMLAnchorElement>("#listening")!;
const retry = document.querySelector<HTMLButtonElement>("#retry")!;
const small = player.querySelector<HTMLElement>("small")!;
const strong = player.querySelector<HTMLElement>("strong")!;
const artistLine = player.querySelector<HTMLElement>(".track span")!;
const cover = player.querySelector<HTMLImageElement>("img")!;

let timer: number | undefined;
let controller: AbortController | null = null;
let sequence = 0;
let coverToken = 0;
let lastTrack: ListenTrack | null = null;
let liveDeadline = 0;

function setCover(art: string) {
    const token = ++coverToken;
    cover.onload = () => {
        if (token === coverToken) cover.hidden = false;
    };
    cover.onerror = () => {
        if (token === coverToken) {
            cover.hidden = true;
            cover.removeAttribute("src");
        }
    };
    if (!art) {
        cover.hidden = true;
        cover.removeAttribute("src");
        return;
    }
    if (cover.getAttribute("src") !== art) {
        cover.hidden = true;
        cover.src = art;
    } else if (cover.complete && cover.naturalWidth > 0) {
        cover.hidden = false;
    } else {
        cover.hidden = true;
    }
}

function renderTrack(track: ListenTrack, live: boolean) {
    player.href = `https://open.spotify.com/track/${encodeURIComponent(track.id)}`;
    player.dataset.live = String(live);
    player.title = [track.song, track.artist].filter(Boolean).join(" · ");
    player.setAttribute(
        "aria-label",
        `${track.song}${track.artist ? ` by ${track.artist}` : ""}${live ? ", listening now" : ""} on Spotify`,
    );
    small.textContent = live
        ? "listening now"
        : track.t !== null
          ? "played " + since(track.t)
          : "last played";
    strong.textContent = track.song;
    artistLine.textContent = track.artist;
    setCover(track.art);
}

function showEmpty() {
    lastTrack = null;
    liveDeadline = 0;
    player.dataset.live = "false";
    player.removeAttribute("href");
    player.removeAttribute("title");
    player.removeAttribute("aria-label");
    small.textContent = "listening";
    strong.textContent = "Spotify";
    artistLine.textContent = "no recent track";
    setCover("");
    retry.hidden = true;
}

function showUnavailable() {
    lastTrack = null;
    liveDeadline = 0;
    player.dataset.live = "false";
    small.textContent = "listening";
    strong.textContent = "Spotify";
    artistLine.textContent = "feed unavailable";
    retry.hidden = false;
}

function expireLive(now: number) {
    if (!lastTrack || !liveDeadline) return;
    if (now < liveDeadline) return;
    liveDeadline = 0;
    lastTrack.live = false;
    renderTrack(lastTrack, false);
}

function handleSuccess(track: ListenTrack) {
    const now = Date.now();
    lastTrack = track;
    if (track.live) liveDeadline = now + CLIENT_FRESH_MS;
    else liveDeadline = 0;
    retry.hidden = true;
    renderTrack(track, track.live);
}

function handleFailure() {
    const now = Date.now();
    if (lastTrack) {
        if (liveDeadline) expireLive(now);
        retry.hidden = false;
        return;
    }
    showUnavailable();
}

function stopPolling() {
    if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
    }
    sequence++;
    controller?.abort();
    controller = null;
}

function schedule() {
    if (timer !== undefined) window.clearTimeout(timer);
    timer = undefined;
    if (document.hidden) return;
    timer = window.setTimeout(() => {
        timer = undefined;
        void listen();
    }, POLL_MS);
}

async function listen(force = false) {
    if (document.hidden) {
        stopPolling();
        return;
    }
    if (controller && !force) return;
    if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
    }
    if (controller) controller.abort();
    const current = ++sequence;
    const own = new AbortController();
    controller = own;
    if (!lastTrack && !player.hasAttribute("href")) {
        retry.hidden = true;
        artistLine.textContent = "checking for a track…";
    }
    const payload = await read("/api/listening", own.signal);
    if (current !== sequence) return;
    controller = null;
    if (own.signal.aborted && document.hidden) return;
    if (!payload) {
        handleFailure();
    } else {
        const track = parseTrack(payload);
        if (track) handleSuccess(track);
        else if (payload.live === false || Object.keys(payload).length === 0) showEmpty();
        else handleFailure();
    }
    schedule();
}

retry.onclick = () => void listen(true);
document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopPolling();
    else void listen(true);
});
window.addEventListener("online", () => void listen(true));
window.addEventListener("pageshow", (event) => {
    if (event.persisted) void listen(true);
});
void listen();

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
