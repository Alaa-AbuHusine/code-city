// What differs between the full app (TanStack Start server) and the published phone build.

import { streamClaudeViaApi, type ClaudeRequest } from "./claude-client";

export interface Platform {
  /** GitHub import needs the server route (the published page cannot reach other hosts). */
  github: boolean;
  /** Streams the answer; `onText` always receives the whole answer so far. */
  streamClaude: (req: ClaudeRequest, onText: (fullText: string) => void, signal?: AbortSignal) => Promise<void>;
  saveFile: (filename: string, text: string) => Promise<void>;
}

const web: Platform = {
  github: true,
  streamClaude: streamClaudeViaApi,
  saveFile: async (filename, text) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },
};

let current: Platform = web;

export const platform = (): Platform => current;
export function setPlatform(p: Partial<Platform>) {
  current = { ...current, ...p };
}
