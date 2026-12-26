import { DurableObject } from "cloudflare:workers";
import { ListeningService } from "./engine.ts";
import type { PublicTrack } from "./state.ts";

export type MusicEnv = {
    Z_LISTEN: KVNamespace;
    LISTENING: DurableObjectNamespace<ListeningRoom>;
    SPOTIFY_CLIENT_ID?: string;
    SPOTIFY_CLIENT_SECRET?: string;
    SPOTIFY_REFRESH_TOKEN?: string;
};

export class ListeningRoom extends DurableObject<MusicEnv> {
    private readonly service: ListeningService;

    constructor(ctx: DurableObjectState, env: MusicEnv) {
        super(ctx, env);
        this.service = new ListeningService(ctx.storage, env, {
            log: (entry) => console.log(JSON.stringify(entry)),
        });
    }

    async getSnapshot(): Promise<PublicTrack> {
        return await this.service.getSnapshot();
    }

    async tick(): Promise<PublicTrack> {
        return await this.service.tick();
    }

    async alarm(): Promise<void> {
        await this.service.tick();
    }
}
