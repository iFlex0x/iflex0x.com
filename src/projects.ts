type Project = {
    repo: string;
    title: string;
    icon: "box" | "code" | "audio" | "screen" | "repo";
    summary: string;
};

const catalog: Project[] = [
    {
        repo: "iflex0x.com",
        title: "iflex0x.com",
        icon: "code",
        summary: "This site, including the little guy in the footer.",
    },
    {
        repo: "APTStudio",
        title: "APTStudio",
        icon: "box",
        summary: "A Windows asset browser and CLI for A Plague Tale.",
    },
    {
        repo: "Unity6-Audio-Modding-Guide",
        title: "Unity 6 audio modding",
        icon: "audio",
        summary: "My guide to replacing sound effects in Unity games.",
    },
    {
        repo: "actualFullScreen",
        title: "actualFullScreen",
        icon: "screen",
        summary: "TypeScript project",
    },
];

export function selectProjects(data: unknown): Project[] {
    if (!Array.isArray(data)) throw new TypeError("Expected a repository list");
    const projects: Project[] = [];
    const seen = new Set(["iflex0x", ".github"]);
    for (const entry of data) {
        if (
            !entry ||
            entry.fork !== false ||
            entry.archived !== false ||
            entry.private !== false ||
            entry.disabled ||
            typeof entry.name !== "string" ||
            !/^[\w.-]{1,100}$/.test(entry.name) ||
            /^\.+$/.test(entry.name)
        )
            continue;
        const name = entry.name.toLowerCase();
        if (seen.has(name)) continue;
        seen.add(name);
        const known = catalog.find((project) => project.repo.toLowerCase() === name);
        const description = typeof entry.description === "string" ? entry.description.trim() : "";
        const language = typeof entry.language === "string" ? entry.language.trim() : "";
        projects.push(
            known ?? {
                repo: entry.name,
                title: entry.name,
                icon: "repo",
                summary:
                    description || (language ? language + " project" : "View repository on GitHub"),
            },
        );
        if (projects.length === 3) break;
    }
    return projects;
}

export async function loadProjects(token?: string): Promise<Project[]> {
    try {
        const response = await fetch(
            "https://api.github.com/users/iFlex0x/repos?type=owner&sort=pushed&direction=desc&per_page=100",
            {
                headers: {
                    "User-Agent": "iflex0x.com",
                    Accept: "application/vnd.github+json",
                    ...(token ? { Authorization: "Bearer " + token } : {}),
                },
                signal: AbortSignal.timeout(5000),
            },
        );
        if (!response.ok) throw new Error("HTTP " + response.status);
        return selectProjects(await response.json());
    } catch (error) {
        console.warn(
            "GitHub unavailable. Using the bundled project list.",
            error instanceof Error ? error.message : "",
        );
        return catalog.slice(0, 3);
    }
}
