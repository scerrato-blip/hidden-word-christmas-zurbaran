import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { handleSessionRequest } from "./session-core.mjs";

export default async (req: Request) => {
  const blobs = getStore({ name: "hidden-word-sessions", consistency: "strong" });
  const store = {
    async get(key: string) {
      return await blobs.get(key, { type: "json", consistency: "strong" });
    },
    async set(key: string, value: unknown) {
      await blobs.setJSON(key, value);
    },
  };

  const expectedPassword = (Netlify.env.get("TEACHER_PASSWORD") || "zurbaran2026").trim();
  return handleSessionRequest(req, { store, expectedPassword });
};

export const config: Config = {
  path: "/api/session",
};
