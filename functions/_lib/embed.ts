const ACCENT = 12976128;
const THUMB = "https://media.iflex0x.com/favicon.png";

type Component = Record<string, unknown>;

function section(components: Component[], accessory: Component): Component {
    return { type: 9, components, accessory };
}

function thumbnail(url: string): Component {
    return { type: 11, media: { url } };
}

function text(content: string): Component {
    return { type: 10, content };
}

function separator(): Component {
    return { type: 14, spacing: 2 };
}

function container(components: Component[]): Component {
    return { type: 17, accent_color: ACCENT, components };
}

function script(component: Component): string {
    const json = JSON.stringify({ component }).replace(/</g, "\\u003c");
    return `<script id="discord:component-embed" type="application/json">${json}</script>`;
}

export function siteEmbed(): string {
    return script(
        container([
            section(
                [
                    text("## iflex0x"),
                    text(
                        "content management for youtube creators, end to end.\nthumbnails, edits, production and communities.",
                    ),
                ],
                thumbnail(THUMB),
            ),
            separator(),
            text("-# iflex0x.com"),
        ]),
    );
}
