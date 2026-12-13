const API_URL = "/api/session";

async function parseJsonResponse(res) {
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function createSession() {
  const res = await fetch(API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "create" }),
    cache: "no-store",
  });
  return parseJsonResponse(res);
}

export async function verifyTeacher(pin, password) {
  const res = await fetch(API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-teacher-password": password,
    },
    body: JSON.stringify({ action: "auth", pin }),
    cache: "no-store",
  });
  return parseJsonResponse(res);
}

export async function fetchSession(pin, role = "board", password = "") {
  const headers = {};
  if (role === "teacher" && password) {
    headers["x-teacher-password"] = password;
  }
  const url = `${API_URL}?pin=${encodeURIComponent(pin)}&role=${encodeURIComponent(role)}`;
  const res = await fetch(url, { headers, cache: "no-store" });
  return parseJsonResponse(res);
}

export async function pushTeacherUpdate(pin, password, patch) {
  const res = await fetch(API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-teacher-password": password,
    },
    body: JSON.stringify({ action: "update", pin, patch }),
    cache: "no-store",
  });
  return parseJsonResponse(res);
}

export async function pushBoardAction(pin, boardAction, payload = {}) {
  const res = await fetch(API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ action: "board-action", pin, boardAction, ...payload }),
    cache: "no-store",
  });
  return parseJsonResponse(res);
}

export function startPolling({ pin, role, password = "", intervalMs = 1000, onData, onError }) {
  let stopped = false;
  let inFlight = false;
  let timer = null;

  async function tick() {
    if (stopped || inFlight) return;
    inFlight = true;
    try {
      const payload = await fetchSession(pin, role, password);
      if (!stopped && onData) onData(payload);
    } catch (err) {
      if (!stopped && onError) onError(err);
    } finally {
      inFlight = false;
      if (!stopped) {
        timer = setTimeout(tick, intervalMs);
      }
    }
  }

  tick();

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
