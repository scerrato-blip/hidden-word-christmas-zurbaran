import { DurableObject } from "cloudflare:workers";
import { handleSessionRequest } from "../netlify/functions/session-core.mjs";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, x-teacher-password",
};

function jsonError(error, status = 400) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...CORS_HEADERS,
    },
  });
}

function randomFourDigitPin() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(1000 + (arr[0] % 9000));
}

function isValidPin(pin) {
  return typeof pin === "string" && /^\d{4}$/.test(pin);
}

export class SessionDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this._ensureTable();
    });
  }

  _ensureTable() {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS session_doc (
        pin TEXT PRIMARY KEY,
        json TEXT NOT NULL
      );
    `);
  }

  async hasActiveSession(now = Date.now()) {
    const rows = this.ctx.storage.sql.exec("SELECT json FROM session_doc LIMIT 1").toArray();
    if (!rows.length) return false;
    try {
      const state = JSON.parse(rows[0].json);
      if (state && (!state.expiresAt || Number(state.expiresAt) >= now)) {
        return true;
      }
      await this.ctx.storage.deleteAll();
      this._ensureTable();
      return false;
    } catch {
      await this.ctx.storage.deleteAll();
      this._ensureTable();
      return false;
    }
  }

  async processRequest({ method, url, teacherPasswordHeader, bodyText, forcedPin }) {
    const store = {
      get: async (pin) => {
        const rows = this.ctx.storage.sql
          .exec("SELECT json FROM session_doc WHERE pin = ?", pin)
          .toArray();
        if (!rows.length) return null;
        try {
          const state = JSON.parse(rows[0].json);
          if (state && state.expiresAt && Number(state.expiresAt) < Date.now()) {
            this.ctx.storage.sql.exec("DELETE FROM session_doc WHERE pin = ?", pin);
            return null;
          }
          return state;
        } catch {
          return null;
        }
      },
      set: async (pin, state) => {
        this.ctx.storage.sql.exec(
          "INSERT OR REPLACE INTO session_doc (pin, json) VALUES (?, ?)",
          pin,
          JSON.stringify(state)
        );
        if (state && state.expiresAt) {
          await this.ctx.storage.setAlarm(Number(state.expiresAt));
        }
      },
    };

    const headers = new Headers();
    headers.set("Content-Type", "application/json");
    if (teacherPasswordHeader) {
      headers.set("x-teacher-password", teacherPasswordHeader);
    }

    const innerReq = new Request(url, {
      method,
      headers,
      body: method === "POST" ? bodyText : undefined,
    });

    const res = await handleSessionRequest(innerReq, {
      store,
      expectedPassword: this.env.TEACHER_PASSWORD || "zurbaran2026",
      forcedPin,
    });

    const outHeaders = Object.fromEntries(res.headers.entries());
    return {
      status: res.status,
      body: await res.text(),
      headers: { ...outHeaders, ...CORS_HEADERS },
    };
  }

  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/api/session") {
      return env.ASSETS.fetch(request);
    }

    const method = request.method.toUpperCase();
    if (method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const teacherPasswordHeader = request.headers.get("x-teacher-password") || "";

    if (method === "GET") {
      const pin = (url.searchParams.get("pin") || "").trim();
      if (!isValidPin(pin)) {
        return jsonError("Invalid Game PIN.", 400);
      }
      const stub = env.SESSIONS.getByName(`session:${pin}`);
      const res = await stub.processRequest({
        method: "GET",
        url: request.url,
        teacherPasswordHeader,
        bodyText: null,
        forcedPin: null,
      });
      return new Response(res.body, { status: res.status, headers: res.headers });
    }

    if (method === "POST") {
      const bodyText = await request.text();
      let body;
      try {
        body = JSON.parse(bodyText);
      } catch {
        return jsonError("Invalid JSON body.", 400);
      }

      if (body?.action === "create") {
        let pin = randomFourDigitPin();
        const now = Date.now();
        for (let i = 0; i < 15; i++) {
          const candidate = i === 0 ? pin : randomFourDigitPin();
          const candidateStub = env.SESSIONS.getByName(`session:${candidate}`);
          if (!(await candidateStub.hasActiveSession(now))) {
            pin = candidate;
            break;
          }
        }
        const stub = env.SESSIONS.getByName(`session:${pin}`);
        const res = await stub.processRequest({
          method: "POST",
          url: request.url,
          teacherPasswordHeader,
          bodyText,
          forcedPin: pin,
        });
        return new Response(res.body, { status: res.status, headers: res.headers });
      }

      const pin = String(body?.pin || "").trim();
      if (!isValidPin(pin)) {
        return jsonError("Invalid Game PIN.", 400);
      }
      const stub = env.SESSIONS.getByName(`session:${pin}`);
      const res = await stub.processRequest({
        method: "POST",
        url: request.url,
        teacherPasswordHeader,
        bodyText,
        forcedPin: null,
      });
      return new Response(res.body, { status: res.status, headers: res.headers });
    }

    return jsonError("Method not allowed.", 405);
  },
};
