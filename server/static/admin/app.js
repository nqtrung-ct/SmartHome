// SmartHome admin UI - plain JS, no build step.
"use strict";

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let token = localStorage.getItem("sh_token") || "";
let eventsTimer = null;
let floorsCache = [];
let devicesCache = [];
let roomsCache = [];
let sttMic = null;
let sttMicGeneration = 0;
let sttSavedEngine = "";
let sttSavedModel = "";

async function loadFloors() {
  floorsCache = await api("/floors").catch(() => []);
  return floorsCache;
}
const floorNames = () => floorsCache.map((f) => f.name);
const floorOptions = (selected) =>
  `<option value="">— chọn tầng —</option>` +
  floorNames().map((f) => `<option value="${esc(f)}" ${f === selected ? "selected" : ""}>${esc(f)}</option>`).join("");
const roomLabel = (r) => (r.floor ? `${r.floor} · ${r.name}` : r.name);

function roomSelectOptions(rooms, selected) {
  return `<option value="">— chưa gán —</option>` + rooms.map((r) =>
    `<option value="${r.id}" ${r.id === selected ? "selected" : ""}>${esc(roomLabel(r))}</option>`).join("");
}

// phòng riêng của thiết bị; rỗng = kế thừa phòng thiết bị gốc
function entityRoomOptions(rooms, own) {
  return `<option value="">— theo thiết bị gốc —</option>` + rooms.map((r) =>
    `<option value="${r.id}" ${r.id === own ? "selected" : ""}>${esc(roomLabel(r))}</option>`).join("");
}

// ---------------------------------------------------------------- api helper

async function api(path, opts = {}) {
  const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
  if (token) headers["Authorization"] = "Bearer " + token;
  const resp = await fetch("/api" + path, { ...opts, headers });
  if (resp.status === 401 && path !== "/health") {
    showLogin();
    throw new Error("401");
  }
  if (!resp.ok) {
    let detail = resp.statusText;
    try { detail = (await resp.json()).detail || detail; } catch {}
    throw new Error(detail);
  }
  return resp.json();
}

function toast(msg, ms = 3500) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

// ---------------------------------------------------------------- login

function showLogin() {
  $("#login").classList.remove("hidden");
}
$("#login-btn").onclick = async () => {
  const value = $("#login-token").value.trim();
  try {
    localStorage.setItem("sh_token", value);
    token = value;
    await api("/rooms");
    $("#login").classList.add("hidden");
    loadTab(currentTab);
  } catch (e) {
    $("#login-error").textContent = "Sai token";
  }
};

// ---------------------------------------------------------------- tabs

let currentTab = "dashboard";
$("#tabs").addEventListener("click", (ev) => {
  const btn = ev.target.closest("button[data-tab]");
  if (!btn) return;
  if (btn.dataset.tab !== "assistant") stopSttMic(true);
  currentTab = btn.dataset.tab;
  $$("#tabs button").forEach((b) => b.classList.toggle("active", b === btn));
  $$(".tab").forEach((t) => t.classList.add("hidden"));
  $("#tab-" + currentTab).classList.remove("hidden");
  clearInterval(eventsTimer);
  if (currentTab === "events") eventsTimer = setInterval(renderEvents, 5000);
  loadTab(currentTab);
});

function loadTab(tab) {
  ({ dashboard: renderDashboard, assistant: renderAssistant,
     devices: renderDevices, discovery: renderDiscovery, voice: renderVoice,
     console: renderConsole, events: renderEvents, settings: renderSettings }[tab] || (() => {}))();
}

// ---------------------------------------------------------------- dashboard: room cards by floor

async function renderDashboard() {
  const el = $("#tab-dashboard");
  const [overview, floors] = await Promise.all([api("/overview"), loadFloors()]);

  // only rooms that actually control/read something
  const withDevices = overview.rooms.filter((r) => r.entities.length > 0);

  const groups = new Map();
  for (const room of withDevices) {
    const f = room.floor || "";
    if (!groups.has(f)) groups.set(f, []);
    groups.get(f).push(room);
  }
  // order: known floors first (as configured), then custom floor names, then rooms without floor
  const order = [
    ...floorNames().filter((f) => groups.has(f)),
    ...[...groups.keys()].filter((f) => f && !floorNames().includes(f)).sort(),
    ...(groups.has("") ? [""] : []),
  ];

  const columns = order.map((floor) => {
    const cards = groups.get(floor).map((room) => {
      // cầu dao đo điện = 1 phần cứng 2 thực thể (công tắc + cảm biến V/kW):
      // gộp số đo vào dòng công tắc, không hiện dòng cảm biến riêng
      const hasSwitchDev = new Set(room.entities
        .filter((x) => x.entity_type === "switch" || x.entity_type === "light")
        .map((x) => x.device_id));
      const meters = new Map();
      for (const s of room.entities) {
        const st = safeJson(s.state);
        if (s.entity_type === "sensor" && hasSwitchDev.has(s.device_id)
            && (st.voltage != null || st.power != null)) {
          meters.set(s.device_id, st);
        }
      }
      const entities = room.entities.filter(
        (e) => !(e.entity_type === "sensor" && meters.has(e.device_id))
      ).map((e) => {
        const state = safeJson(e.state);
        // tổng quan chỉ xem trạng thái — điều khiển ở tab Thiết bị hoặc bằng giọng nói
        let control = "";
        if (e.driver === "broadlink") {
          // thiết bị IR không phản hồi trạng thái thật — không hiện bật/tắt
          control = `<span class="small muted">📡 IR</span>`;
        } else if (["switch", "light", "fan", "media"].includes(e.entity_type)) {
          // trạng thái + số đo xếp cột bên phải: trạng thái trên, giá trị dưới
          const st = `<span class="small ${state.state === "on" ? "ok" : "muted"}">${state.state === "on" ? "● Đang bật" : "○ Đang tắt"}</span>`;
          const m = meters.get(e.device_id);
          control = `<div class="stats-col">${st}${m ? `<span class="small muted">${meterText(m)}</span>` : ""}</div>`;
        } else if (e.entity_type === "climate") {
          const on = state.state === "on";
          const temp = on && state.temperature ? ` · ${state.temperature}°C` : "";
          control = `<span class="small ${on ? "ok" : "muted"}">${on ? `❄ Đang bật${temp}` : "○ Đang tắt"}</span>`;
        } else if (e.entity_type === "camera") {
          const on = state.state === "on";
          control = `<span class="small ${on ? "ok" : "muted"}">${on ? "● Đang bật" : "○ Đang tắt"}</span>`;
        } else if (e.entity_type === "sensor") {
          // values older than an hour are stale - show a dash, not old numbers
          const stale = e.updated_at && (Date.now() - new Date(e.updated_at).getTime() > 3600000);
          control = `<span class="small muted">${stale ? "—" : sensorText(state)}</span>`;
        }
        return `<div class="entity">
            <div><div class="name">${esc(e.name)}</div>
            <div class="sub">${esc(e.device_name)} · ${typeVi(e.entity_type)}</div></div>
            ${control}
          </div>`;
      }).join("");

      return `<div class="card"><h2>🚪 ${esc(room.name)}</h2>${entities}</div>`;
    }).join("");
    const heading = floor ? `🏢 ${esc(floor)}` : "🏢 Chưa xếp tầng";
    return `<div class="floor-col"><h3 class="floor-heading">${heading}</h3>${cards}</div>`;
  }).join("");

  el.innerHTML = columns
    ? `<div class="floor-columns">${columns}</div>`
    : `<div class="card muted">Chưa có phòng nào có thiết bị. Thêm phòng ở <b>Thiết đặt → Phòng &amp; tầng</b>, rồi thêm thiết bị ở tab <b>Quét mạng</b>.<br><span class="small">Phòng đã tạo nhưng chưa có thiết bị sẽ được ẩn ở trang này.</span></div>`;
}

function safeJson(s) { try { return JSON.parse(s || "{}"); } catch { return {}; } }
function typeVi(t) {
  return {
    switch: "công tắc", light: "đèn", climate: "điều hòa",
    fan: "quạt", media: "TV/loa",
    sensor: "cảm biến", camera: "camera", controller: "điều khiển",
  }[t] || t;
}
function meterText(state) {
  // số đo của cầu dao đo điện (V/kW) — hiển thị cùng dòng công tắc
  const bits = [];
  if (state.voltage != null) bits.push(state.voltage.toFixed(0) + "V");
  if (state.power != null) bits.push(state.power >= 1000 ? (state.power / 1000).toFixed(1) + " kW" : state.power.toFixed(0) + " W");
  return bits.join(" · ");
}
function sensorText(state) {
  // inverter điện mặt trời: nhãn 3 số như card trên màn hình treo tường
  // (tiêu thụ / đang sản xuất / pin) — state có key riêng pv_power nên dễ nhận
  if (state.pv_power != null || state.battery_soc != null) {
    const w = (v) => v == null ? null
      : v >= 1000 ? (v / 1000).toLocaleString("vi-VN", { maximumFractionDigits: 2 }) + " kW"
      : Math.round(v) + " W";
    const bits = [];
    if (w(state.load_power) != null) bits.push("⚡ " + w(state.load_power));
    if (w(state.pv_power) != null) bits.push("☀️ " + w(state.pv_power));
    if (state.battery_soc != null) bits.push("🔋 " + state.battery_soc + "%");
    if (bits.length) return bits.join(" · ");
  }
  const bits = [];
  if (state.temperature != null) bits.push("🌡 " + state.temperature + "°C");
  if (state.humidity != null) bits.push("💧 " + state.humidity + "%");
  if (state.battery != null) bits.push("🔋 " + state.battery + "%");
  if (state.power != null) bits.push("⚡ " + (state.power >= 1000 ? (state.power / 1000).toFixed(1) + " kW" : state.power.toFixed(0) + " W"));
  if (state.voltage != null) bits.push(state.voltage.toFixed(0) + "V");
  return bits.join(" · ") || "chưa có số liệu";
}

// ---------------------------------------------------------------- rooms & floors (gộp trong tab Thiết đặt)

async function renderRooms() {
  const el = $("#rooms-mgmt");
  if (!el) return;  // chưa vào tab Thiết đặt
  const [rooms, floors] = await Promise.all([api("/rooms"), loadFloors()]);
  const sum = $("#rooms-summary");
  if (sum) sum.textContent = `🏠 Phòng & tầng — ${rooms.length} phòng · ${floors.length} tầng`;

  const floorRows = floors.map((f) => `
    <div class="row manage-row">
      <input id="floor-name-${f.id}" value="${esc(f.name)}" style="width:200px">
      <button class="small-btn" onclick="saveFloor(${f.id})">💾</button>
      <button class="small-btn danger" onclick="delFloor(${f.id}, ${esc(JSON.stringify(f.name))})">🗑</button>
    </div>`).join("");

  const roomRows = rooms.map((r) => `
    <div class="row manage-row" style="flex-wrap:wrap">
      <input id="room-name-${r.id}" value="${esc(r.name)}" style="width:150px">
      <select id="room-floor-${r.id}" onchange="saveRoom(${r.id})">${floorOptions(r.floor)}</select>
      <input id="room-alias-${r.id}" value="${esc(r.aliases)}" placeholder="bí danh" style="width:180px">
      <span class="small muted" style="min-width:70px">${r.entity_count} thực thể</span>
      <button class="small-btn" onclick="saveRoom(${r.id})">💾</button>
      <button class="small-btn danger" onclick="delRoom(${r.id}, ${esc(JSON.stringify(r.name))})">🗑</button>
    </div>`).join("");

  el.innerHTML = `
    <h3 style="margin:8px 0 6px">🏢 Tầng</h3>
    <p class="small muted">Đổi tên tầng sẽ áp dụng cho mọi phòng của tầng đó. Xóa tầng không xóa phòng — phòng chỉ mất tầng.</p>
    <div class="row" style="margin-bottom:10px">
      <input id="new-floor" placeholder="Tên tầng mới (VD: Tầng hầm)" style="width:200px">
      <button class="primary small-btn" onclick="addFloor()">+ Thêm tầng</button>
    </div>
    ${floorRows || `<p class="muted small">Chưa có tầng nào.</p>`}
    <h3 style="margin:14px 0 6px">🚪 Phòng</h3>
    <p class="small muted">Sửa tên / tầng / bí danh rồi bấm 💾. Bí danh giúp nhận ra phòng khi nói ("bật đèn phòng ngủ").</p>
    <div class="row" style="margin-bottom:10px">
      <input id="new-room" placeholder="Tên phòng mới (VD: Phòng ngủ)" style="width:150px">
      <select id="new-room-floor">${floorOptions("")}</select>
      <input id="new-room-aliases" placeholder="Bí danh (VD: ngủ,bedroom)" style="width:180px">
      <button class="primary small-btn" onclick="addRoom()">+ Thêm phòng</button>
    </div>
    ${roomRows || `<p class="muted small">Chưa có phòng nào.</p>`}`;
}

window.addFloor = async () => {
  const name = $("#new-floor").value.trim();
  if (!name) return;
  try { await api("/floors", { method: "POST", body: JSON.stringify({ name }) }); renderRooms(); }
  catch (e) { toast("Lỗi: " + e.message); }
};
window.saveFloor = async (id) => {
  const name = $(`#floor-name-${id}`).value.trim();
  if (!name) { toast("Tên tầng không được trống"); return; }
  try { await api(`/floors/${id}`, { method: "PATCH", body: JSON.stringify({ name }) }); toast("Đã lưu tầng"); }
  catch (e) { toast("Lỗi: " + e.message); }
};
window.delFloor = async (id, name) => {
  if (!confirm(`Xóa tầng "${name}"? Các phòng của tầng này sẽ thành "chưa xếp tầng".`)) return;
  await api(`/floors/${id}`, { method: "DELETE" }).catch((e) => toast("Lỗi: " + e.message));
  renderRooms();
};
window.addRoom = async () => {
  const name = $("#new-room").value.trim();
  if (!name) return;
  try {
    await api("/rooms", {
      method: "POST",
      body: JSON.stringify({ name, floor: $("#new-room-floor").value, aliases: $("#new-room-aliases").value }),
    });
    renderRooms();
  } catch (e) { toast("Lỗi: " + e.message); }
};
window.saveRoom = async (id) => {
  const body = {
    name: $(`#room-name-${id}`).value.trim(),
    floor: $(`#room-floor-${id}`).value,
    aliases: $(`#room-alias-${id}`).value.trim(),
  };
  if (!body.name) { toast("Tên phòng không được trống"); return; }
  try { await api(`/rooms/${id}`, { method: "PATCH", body: JSON.stringify(body) }); toast("Đã lưu phòng"); }
  catch (e) { toast("Lỗi: " + e.message); }
};
window.delRoom = async (id, name) => {
  if (!confirm(`Xóa phòng "${name}"? Thiết bị trong phòng sẽ thành "chưa gán phòng".`)) return;
  await api(`/rooms/${id}`, { method: "DELETE" }).catch((e) => toast("Lỗi: " + e.message));
  renderRooms();
};

// ---------------------------------------------------------------- assistant (AI models + voice test)

const dot = (ok, okText, badText) =>
  ok ? `<span class="badge on">${okText}</span>` : `<span class="badge off">${badText}</span>`;

async function renderAssistant() {
  stopSttMic(true);
  const el = $("#tab-assistant");
  // trạng thái phải probe Ollama (đến 5s khi Ollama tắt) — hiện chỗ này ngay
  // kẻo tab trắng trơn trông như hỏng
  el.innerHTML = `<div class="card muted">Đang tải trạng thái trợ lý…</div>`;
  const st = await api("/assistant/status").catch(() => null);
  if (!st) { el.innerHTML = `<div class="card muted">Không tải được trạng thái trợ lý.</div>`; return; }
  sttSavedEngine = st.stt.engine;
  sttSavedModel = st.stt.model_dir_rel;

  // --- LLM (Ollama local hoặc dịch vụ OpenAI-compatible) ---
  const cloud = st.llm.engine === "openai";
  // dropdown local dùng danh sách OLLAMA riêng (models theo engine hiện tại
  // — đang cấu hình cloud thì toàn tên cloud, đổi select về local là trượt)
  const ollamaList = (st.llm.ollama_models?.length ? st.llm.ollama_models : st.llm.models);
  const llmModels = ollamaList.length
    ? ollamaList.map((m) => `<option value="${esc(m.name)}" ${m.name === st.llm.model ? "selected" : ""}>${esc(m.name)}${m.size_gb ? ` (${m.size_gb} GB)` : ""}</option>`).join("")
    : `<option value="${esc(st.llm.model)}">${esc(st.llm.model)}</option>`;
  const cloudList = (st.llm.cloud_models?.length ? st.llm.cloud_models
    : (cloud ? st.llm.models : []));
  el.innerHTML = `
    <div class="card">
      <h2>🧠 Mô hình ngôn ngữ ${dot(st.llm.reachable, cloud ? "kết nối được" : "đang chạy", "không kết nối được")}</h2>
      <div class="row">
        <label class="small muted">Engine</label>
        <select id="llm-engine" style="min-width:220px" onchange="toggleLlmEngine(this.value)">
          <option value="none" ${st.llm.engine === "none" ? "selected" : ""}>Không có AI (lệnh có sẵn)</option>
          <option value="ollama" ${st.llm.engine === "ollama" ? "selected" : ""}>Ollama (ưu tiên, cloud dự phòng)</option>
          <option value="openai" ${cloud ? "selected" : ""}>Đám mây (OpenAI-compatible)</option>
        </select>
        <button class="primary small-btn" onclick="saveAssistantConfig()">💾 Lưu</button>
        <button class="small-btn" onclick="testLlm()">▶ Thử LLM</button>
      </div>
      <div id="llm-ollama-fields" style="display:${st.llm.engine === "none" ? "none" : "block"}">
        <div class="row">
          <label class="small muted">Model</label>
          <input id="llm-model-ollama" list="ollama-model-list" value="${esc(cloud ? st.llm.local_model : st.llm.model || '')}" placeholder="qwen3:8b" style="min-width:220px">
          <datalist id="ollama-model-list">${ollamaList.map((m) => `<option value="${esc(m.name)}">`).join("")}</datalist>
        </div>
        <div class="row"><label class="small muted">Ollama URL</label>
          <input id="llm-ollama-url" value="${esc(st.llm.ollama_url || '')}" placeholder="http://127.0.0.1:11434" style="width:260px"></div>
      </div>
      <div class="row">
        <label class="small"><input type="checkbox" id="llm-keep-alive" ${st.llm.keep_alive ? "checked" : ""}
          onchange="saveKeepAlive(this.checked)"> Giữ model LLM và Qwen STT trong GPU luôn</label>
        <span class="small muted">Nạp model LLM Ollama và Qwen CUDA khi bật và khi server khởi động. Qwen STT qua Ollama được nạp khi nhận dạng lần đầu và dùng cùng thời gian giữ model. Khi tắt, model được dỡ sau 5 phút không dùng. Ollama trên máy này khởi động lại khi bật và lúc 00:00 hằng ngày; lệnh AI đang chạy sẽ bị gián đoạn.</span>
      </div>
      <div id="llm-cloud-fields" style="display:${st.llm.engine === 'none' ? 'none' : 'block'}">
        <p class="small muted">Cloud dự phòng khi Ollama không truy cập được; để trống nếu không dùng.</p>
        <div class="row">
          <label class="small muted">Base URL</label>
          <input id="llm-base-url" value="${esc(st.llm.base_url || "")}" placeholder="https://api.openai.com/v1" style="width:260px">
        </div>
        <div class="row">
          <label class="small muted">API key</label>
          <input id="llm-api-key" type="password" style="width:260px"
            placeholder="${st.llm.api_key_set ? "đã lưu — nhập giá trị mới nếu muốn đổi" : "sk-..."}">
        </div>
        <div class="row">
          <label class="small muted">Model</label>
          <input id="llm-model-cloud" list="llm-model-list" value="${esc((cloud ? st.llm.model : st.llm.cloud_model) || "")}"
            placeholder="gpt-4o-mini / deepseek-chat / ..." style="min-width:220px">
          <datalist id="llm-model-list">${cloudList.map((m) => `<option value="${esc(m.name)}">`).join("")}</datalist>
        </div>
        <div class="row">
          <label class="small"><input type="checkbox" id="llm-fallback" ${st.llm.fallback ? "checked" : ""}>
            Lỗi/mất mạng → tự chuyển Ollama local</label>
        </div>
        <div class="row">
          <label class="small muted">Model dự phòng</label>
          <input id="llm-local-model" value="${esc(st.llm.local_model || "")}"
            placeholder="${esc(st.llm.model || "qwen3:8b")}" style="min-width:220px">
        </div>
        <p class="small muted">Hỗ trợ mọi dịch vụ tương thích OpenAI: <code>api.openai.com/v1</code>,
          <code>openrouter.ai/api/v1</code>, <code>api.deepseek.com/v1</code>, <code>api.groq.com/openai/v1</code>…
          Key lưu trong <code>config.yaml</code> (đã git-ignore).</p>
        ${st.llm.error ? `<p class="small error">Lỗi kết nối: ${esc(st.llm.error)}</p>` : ""}
      </div>
      <div id="llm-test-out" class="console-out muted small"></div>
    </div>

    <div class="card">
      <h2>🎙 Nhận dạng giọng nói (STT) ${dot(st.stt.loaded, st.stt.engine.startsWith("qwen3_") ? "đã cấu hình" : "model đã nạp", "chưa nạp")}</h2>
      ${!st.stt.loaded && st.stt.error ? `<p class="small error">Lý do: ${esc(st.stt.error)}</p>` : ""}
      <div class="row">
        <label class="small muted">Engine</label>
        <select id="stt-engine">
          <option value="none" ${st.stt.engine === "none" ? "selected" : ""}>none (tắt)</option>
          <option value="sherpa" ${st.stt.engine === "sherpa" ? "selected" : ""}>sherpa-onnx Zipformer-vi</option>
          <option value="qwen3_torch" ${st.stt.engine === "qwen3_torch" ? "selected" : ""}>Qwen3-ASR-1.7B (Windows CUDA)</option>
          <option value="qwen3_ollama" ${st.stt.engine === "qwen3_ollama" ? "selected" : ""}>Qwen3-ASR qua Ollama</option>
        </select>
        <button class="primary small-btn" onclick="saveAssistantConfig()">💾 Lưu</button>
      </div>
      <div class="row">
        <label class="small muted">Ollama URL cho STT</label>
        <input id="stt-qwen-ollama-url" value="${esc(st.stt.qwen_ollama_url || '')}" placeholder="http://127.0.0.1:11434" style="width:240px">
        <label class="small muted">Model</label>
        <input id="stt-qwen-ollama-model" value="${esc(st.stt.qwen_ollama_model || '')}" placeholder="frozenlab/qwen3-asr:1.7b" style="width:230px">
        <span class="small muted">Ollama cần hỗ trợ Qwen3-ASR và có model này. Khi lỗi dùng Sherpa trên máy này.</span>
      </div>
      <div class="row">
        <label class="small muted">Tệp ngữ cảnh Qwen (.md)</label>
        <input id="stt-qwen-context" value="${esc(st.stt.qwen_context_file || "")}" placeholder="data/qwen3-asr-context.md" style="width:300px">
        <span class="small muted">Chỉ dùng cho Qwen CUDA; không áp dụng cho Qwen qua Ollama.</span>
      </div>
      <div class="row">
        <label class="small muted">Model Sherpa</label>
        <select id="stt-model-dir" style="min-width:220px">
          ${st.stt.models.length
            ? st.stt.models.map((m) => `<option value="${esc(m.dir)}" ${m.dir === st.stt.model_dir_rel ? "selected" : ""}>${esc(m.dir)} (${m.size_mb} MB${m.hotwords ? ", hotwords" : ""})</option>`).join("")
            : `<option value="${esc(st.stt.model_dir_rel || "")}">${esc(st.stt.model_dir_rel || "data/models/stt")}</option>`}
        </select>
        <button class="small-btn" onclick="saveAssistantConfig()">💾 Lưu model</button>
      </div>
      <div class="row">
        <label class="small muted">Câu thử</label>
        <input id="stt-test-text" value="Hãy hẹn giờ 15 phút nữa nhắc tôi tắt bếp." style="width:300px">
        <button class="small-btn" onclick="testStt()">▶ Thử STT</button>
        <button class="small-btn" id="stt-mic-btn" onclick="toggleSttMic()">🎤 Thử bằng micro</button>
      </div>
      <div id="stt-test-out" class="console-out muted small"></div>
      ${!st.stt.loaded ? `<p class="small">Cài đặt: <code>pip install -r optional-requirements.txt</code>, tải model Zipformer-vi (mục Vietnamese) từ
        <a href="https://k2-fsa.github.io/sherpa/onnx/pretrained_models/index.html" target="_blank" rel="noopener">sherpa-onnx</a>,
        giải nén vào <code>data/models/stt/</code> (tokens.txt + encoder/decoder/joiner .onnx), chọn engine sherpa rồi Lưu.</p>` : ""}
    </div>

    <div class="card">
      <h2>🔊 Chuyển giọng nói (TTS) ${dot(st.tts.loaded, "sẵn sàng", "chỉ hiện text")}</h2>
      ${!st.tts.loaded && st.tts.error ? `<p class="small error">Lý do: ${esc(st.tts.error)}</p>` : ""}
      <div class="row">
        <label class="small muted">Engine</label>
        <select id="tts-engine">
          <option value="none" ${st.tts.engine === "none" ? "selected" : ""}>none (tắt)</option>
          <option value="http" ${st.tts.engine === "http" ? "selected" : ""}>http (POST text → wav)</option>
        </select>
        <input id="tts-url" value="${esc(st.tts.http_url)}" placeholder="http://127.0.0.1:8125/tts" style="width:230px">
        <label class="small muted">Model</label>
        <select id="tts-model" onchange="toggleTtsVoice(this.value)">
          <option value="piper" ${st.tts.model === "piper" ? "selected" : ""}>Piper (cũ)</option>
          <option value="vieneu" ${st.tts.model === "vieneu" ? "selected" : ""}>VieNeu v3 Turbo</option>
        </select>
        <label class="small muted">Giọng đọc</label>
        ${["piper", "vieneu"].map((model) => {
          const voices = st.tts.voices?.[model] || [];
          const saved = st.tts[`${model}_voice`] || "";
          return `<select id="tts-voice-${model}" style="display:${st.tts.model === model ? "" : "none"};max-width:280px" ${voices.length ? "" : "disabled"}>
            ${saved && !voices.some((v) => v.id === saved) ? `<option value="${esc(saved)}">${esc(saved)} (đang lưu)</option>` : ""}
            <option value="" ${!saved ? "selected" : ""}>Mặc định</option>
            ${voices.map((v) => `<option value="${esc(v.id)}" ${v.id === saved ? "selected" : ""}>${esc(v.label)}</option>`).join("")}
          </select>`;
        }).join("")}
        <button class="primary small-btn" onclick="saveAssistantConfig()">💾 Lưu</button>
        <button class="small-btn" onclick="testTts()">▶ Phát thử</button>
      </div>
      ${st.tts.voices_error ? `<p class="small error">${esc(st.tts.voices_error)}</p>` : ""}
      <p class="small muted">Phát thử dùng giọng đang chọn; bấm Lưu để áp dụng cho trợ lý.</p>
      <div id="tts-test-out" class="console-out muted small"></div>
    </div>`;
}

window.toggleTtsVoice = (model) => {
  for (const name of ["piper", "vieneu"]) $("#tts-voice-" + name).style.display = name === model ? "" : "none";
};

window.toggleLlmEngine = (engine) => {
  // xem trước fields của engine mới ngay khi đổi select (chưa lưu)
  $("#llm-ollama-fields").style.display = engine === "none" ? "none" : "block";
  $("#llm-cloud-fields").style.display = engine === "none" ? "none" : "block";
};

window.saveAssistantConfig = async () => {
  const engine = $("#llm-engine")?.value || "ollama";
  const body = {
    llm_engine: engine,
    llm_model: engine === "openai"
      ? ($("#llm-model-cloud")?.value.trim() || null)
      : ($("#llm-model-ollama")?.value || null),
    llm_base_url: $("#llm-base-url")?.value.trim() || null,
    llm_api_key: $("#llm-api-key")?.value.trim() || null,
    llm_cloud_model: engine === "ollama" ? ($("#llm-model-cloud")?.value.trim() ?? null) : null,
    llm_fallback: engine === "openai" ? ($("#llm-fallback")?.checked ?? null) : null,
    llm_local_model: engine === "openai" ? ($("#llm-local-model")?.value.trim() || null) : null,
    llm_ollama_url: $("#llm-ollama-url")?.value.trim() ?? null,
    stt_engine: $("#stt-engine")?.value || null,
    stt_model_dir: $("#stt-model-dir")?.value || null,
    stt_qwen_context_file: $("#stt-qwen-context")?.value ?? null,
    stt_qwen_ollama_url: $("#stt-qwen-ollama-url")?.value.trim() ?? null,
    stt_qwen_ollama_model: $("#stt-qwen-ollama-model")?.value.trim() ?? null,
    tts_engine: $("#tts-engine")?.value || null,
    tts_http_url: $("#tts-url")?.value ?? null,
    tts_model: $("#tts-model")?.value || null,
    tts_piper_voice: $("#tts-voice-piper")?.disabled ? null : $("#tts-voice-piper")?.value,
    tts_vieneu_voice: $("#tts-voice-vieneu")?.disabled ? null : $("#tts-voice-vieneu")?.value,
  };
  try {
    const res = await api("/assistant/config", { method: "POST", body: JSON.stringify(body) });
    toast(res.changed.length ? "Đã lưu: " + res.changed.join("; ") : "Không có gì thay đổi");
    setTimeout(renderAssistant, 400);
  } catch (e) { toast("Lỗi: " + e.message); }
};

window.saveKeepAlive = async (on) => {
  try {
    const res = await api("/assistant/config", { method: "POST", body: JSON.stringify({ llm_keep_alive: on }) });
    toast(res.changed.length ? "Đã lưu: " + res.changed.join("; ") : "Không có gì thay đổi");
  } catch (e) { toast("Lỗi: " + e.message); }
};

window.testStt = async () => {
  const out = $("#stt-test-out");
  out.classList.remove("muted");
  out.textContent = "…";
  try {
    const res = await api("/assistant/test-stt", {
      method: "POST",
      body: JSON.stringify({ text: $("#stt-test-text")?.value.trim() || "Hãy hẹn giờ 15 phút nữa nhắc tôi tắt bếp." }),
    });
    out.textContent = `Nghe: ${res.transcript}\n` +
      `STT ${res.stt_ms} ms · piper ${res.synth_ms} ms · ${res.model_dir}`;
  } catch (e) { out.textContent = "Lỗi: " + e.message; }
};

function pcm16At16k(chunks, sourceRate) {
  const length = chunks.reduce((n, c) => n + c.length, 0);
  const source = new Float32Array(length);
  let offset = 0;
  for (const chunk of chunks) { source.set(chunk, offset); offset += chunk.length; }
  const count = Math.floor(length * 16000 / sourceRate);
  const bytes = new ArrayBuffer(count * 2);
  const view = new DataView(bytes);
  for (let i = 0; i < count; i++) {
    const pos = i * sourceRate / 16000;
    const lo = Math.floor(pos), hi = Math.min(lo + 1, length - 1);
    const sample = Math.max(-1, Math.min(1, source[lo] + (source[hi] - source[lo]) * (pos - lo)));
    view.setInt16(i * 2, sample < 0 ? sample * 32768 : sample * 32767, true);
  }
  return bytes;
}

async function stopSttMic(discard = false) {
  sttMicGeneration++;
  const rec = sttMic;
  sttMic = null;
  if (!rec) return;
  clearTimeout(rec.timer);
  rec.processor.onaudioprocess = null;
  rec.source.disconnect();
  rec.processor.disconnect();
  rec.stream.getTracks().forEach((track) => track.stop());
  await rec.context.close().catch(() => {});
  const button = $("#stt-mic-btn"), out = $("#stt-test-out");
  if (button) button.textContent = "🎤 Thử bằng micro";
  if (discard || !out) return;
  out.textContent = "Đang nhận diện…";
  try {
    const pcm = pcm16At16k(rec.chunks, rec.rate);
    const res = await api("/assistant/test-stt-mic", {
      method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: pcm,
    });
    out.textContent = res.transcript ? `Nghe: ${res.transcript}\nSTT ${res.stt_ms} ms` : (res.message || "Không nghe rõ, hãy thử lại.");
  } catch (e) { out.textContent = "Lỗi: " + e.message; }
}

window.toggleSttMic = async () => {
  if (sttMic) return stopSttMic();
  const out = $("#stt-test-out"), button = $("#stt-mic-btn");
  if ($("#stt-engine").value !== sttSavedEngine ||
      (sttSavedEngine === "sherpa" && $("#stt-model-dir").value !== sttSavedModel)) {
    out.textContent = "Hãy lưu engine và model STT đã chọn trước khi thử micro.";
    return;
  }
  const generation = ++sttMicGeneration;
  if (!navigator.mediaDevices?.getUserMedia) {
    out.textContent = "Trình duyệt cần HTTPS hoặc localhost để dùng micro.";
    return;
  }
  let stream, context;
  try {
    button.disabled = true;
    out.textContent = "Đang xin quyền micro…";
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true } });
    if (generation !== sttMicGeneration || currentTab !== "assistant") {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    context = new (window.AudioContext || window.webkitAudioContext)();
    await context.resume();
    if (generation !== sttMicGeneration || currentTab !== "assistant") {
      stream.getTracks().forEach((track) => track.stop());
      await context.close();
      return;
    }
    const source = context.createMediaStreamSource(stream);
    const processor = context.createScriptProcessor(4096, 1, 1);
    const rec = { stream, context, source, processor, rate: context.sampleRate, chunks: [] };
    processor.onaudioprocess = (ev) => rec.chunks.push(new Float32Array(ev.inputBuffer.getChannelData(0)));
    source.connect(processor);
    processor.connect(context.destination);
    sttMic = rec;
    rec.timer = setTimeout(() => stopSttMic(), 19500);
    button.textContent = "⏹ Dừng và nhận diện";
    out.textContent = "Đang nghe… Nhấn Dừng khi nói xong (tối đa 20 giây).";
  } catch (e) {
    if (stream) stream.getTracks().forEach((track) => track.stop());
    if (context) await context.close().catch(() => {});
    out.textContent = "Không mở được micro: " + e.message;
  } finally { if (button) button.disabled = false; }
};

window.testLlm = async () => {
  const out = $("#llm-test-out");
  out.classList.remove("muted");
  out.textContent = "…";
  const t0 = performance.now();
  try {
    const res = await api("/command", {
      method: "POST",
      body: JSON.stringify({ text: "tắt tất cả đèn rồi cho mình biết thời tiết hôm nay" }),
    });
    const ms = Math.round(performance.now() - t0);
    out.textContent = `Đường dẫn: ${res.engine}${res.llm_engine ? ` (${res.llm_engine})` : ""} · ${ms} ms\nTrả lời: ${res.reply}` +
      (res.actions?.length ? `\nHành động: ${res.actions.map((a) => JSON.stringify(a)).join(" | ")}` : "");
  } catch (e) { out.textContent = "Lỗi: " + e.message; }
};

window.testTts = async () => {
  const out = $("#tts-test-out");
  out.classList.remove("muted");
  out.textContent = "Đang tổng hợp…";
  try {
    const resp = await fetch("/api/assistant/test-tts", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ text: "Đã tắt điều hòa phòng ngủ.", model: $("#tts-model").value,
        voice: $("#tts-voice-" + $("#tts-model").value).value }),
    });
    if (!resp.ok) {
      let detail = resp.statusText;
      try { detail = (await resp.json()).detail; } catch {}
      out.textContent = "❌ " + detail;
      return;
    }
    const ms = resp.headers.get("X-Latency-Ms");
    const rate = resp.headers.get("X-Sample-Rate");
    const blob = await resp.blob();
    new Audio(URL.createObjectURL(blob)).play();
    out.textContent = `✅ Đang phát · tổng hợp ${ms} ms · ${rate} Hz · ${(blob.size / 1024).toFixed(0)} KB`;
  } catch (e) { out.textContent = "Lỗi: " + e.message; }
};

// ---------------------------------------------------------------- devices

// --- quản lý góc quay camera (PTZ NetSDK) ---
let ptzEntityId = null;
let ptzHome = "";

function ptzDriverData(id) {
  const dev = (devicesCache || []).flatMap((d) => d.entities).find((e) => e.id === id);
  try { return JSON.parse((dev && dev.driver_data) || "{}"); } catch { return {}; }
}

function openPtzModal(id) {
  ptzEntityId = id;
  renderPtzList();
  $("#ptz-modal").classList.remove("hidden");
}

async function ptzAction(action, index = 0, name = "") {
  const d = await api(`/entities/${ptzEntityId}/ptz`, {
    method: "POST", body: JSON.stringify({ action, index, name }),
  }).catch((e) => { alert(e.message || "Lỗi"); return null; });
  if (!d) return;
  if (d.presets) renderPtzList(d.presets, d.home !== undefined ? d.home : ptzHome);
}

function renderPtzList(presets, home) {
  if (!presets || home === undefined) {
    const dd = ptzDriverData(ptzEntityId);
    presets = presets || dd.presets || [];
    if (home === undefined) home = dd.home_preset || "";
  }
  ptzHome = home;
  const el = $("#ptz-list");
  el.innerHTML = presets.length ? presets.map((p, i) => {
    const isHome = p.name === home;
    return `
    <div class="entity">
      <div style="flex:1"><div class="name">${isHome ? "⭐" : "🎯"} ${esc(p.name)}
        ${isHome ? '<span class="badge on">mặc định</span>' : ""}</div>
        <div class="sub">ngang ${Math.round(p.pan / 10)}° · dọc ${Math.round(p.tilt / 10)}°</div></div>
      <div class="row">
        <button class="small-btn${isHome ? " primary" : ""}" onclick="ptzAction('home', ${i})"
          title="${isHome ? "Bỏ làm góc mặc định" : "Đặt làm góc mặc định — camera tự quay về sau 1 phút"}">${isHome ? "⭐" : "☆"}</button>
        <button class="small-btn" onclick="ptzAction('goto', ${i})" title="Quay camera về góc này">Quay tới</button>
        <button class="small-btn danger" onclick="ptzAction('del', ${i})">🗑</button>
      </div>
    </div>`;
  }).join("")
    : `<p class="muted small">Chưa có góc nào. Xoay camera tới vị trí mong muốn (app Imou) rồi bấm "Lưu góc hiện tại".</p>`;
}

// --- điều khiển TV Android (remote trong modal) ---
let tvEntityId = null;
let tvTimer = null;
let tvBusy = false;

window.openTvModal = (id) => {
  tvEntityId = id;
  $("#tv-modal").classList.remove("hidden");
  tvRefresh();
  clearInterval(tvTimer);
  tvTimer = setInterval(tvRefresh, 5000);  // driver đẩy trạng thái realtime — poll nhẹ
};

$("#tv-close").onclick = () => {
  $("#tv-modal").classList.add("hidden");
  clearInterval(tvTimer);
};

async function tvRefresh() {
  if (tvBusy) return;
  tvBusy = true;
  const el = $("#tv-status");
  try {
    const res = await api(`/entities/${tvEntityId}/state`);
    const s = res.state || {};
    if (s.state !== "on") {
      el.innerHTML = `<span class="badge off">đang tắt</span> <span class="small muted">bấm "Bật" — TV mất vài giây để khởi động</span>`;
    } else {
      const bits = [
        s.app ? `📺 ${esc(s.app)}` : "",
        s.volume != null ? `🔊 ${s.volume}` : "",
        s.muted ? "🔇 đang tắt tiếng" : "",
      ].filter(Boolean).join(" · ");
      el.innerHTML = `<span class="badge on">đang bật</span> <span class="small">${bits}</span>`;
    }
  } catch (e) {
    el.innerHTML = `<span class="badge off">không thấy TV</span> <span class="small muted">${esc(e.message || "")}</span>`;
  } finally {
    tvBusy = false;
  }
}

async function tvCmd(command) {
  try {
    await api(`/entities/${tvEntityId}/command`, { method: "POST", body: JSON.stringify({ command }) });
  } catch (e) { toast("❌ " + (e.message || "Lỗi")); }
  setTimeout(tvRefresh, 1500);  // đợi TV áp dụng rồi đọc lại trạng thái
}

async function tvApp(app) {
  const pkg = {
    youtube: "com.google.android.youtube.tv",
    netflix: "com.netflix.ninja",
    spotify: "com.spotify.tv.android",
  }[app];
  try {
    await api(`/entities/${tvEntityId}/command`, { method: "POST", body: JSON.stringify({ command: "set", params: { app: pkg } }) });
  } catch (e) { toast("❌ " + (e.message || "Lỗi")); }
  setTimeout(tvRefresh, 2500);
}

let recordingEntity = null;
let recordingAbort = null;
let recordingUrl = null;
function stopRecording() {
  if (recordingAbort) recordingAbort.abort();
  recordingAbort = null;
  const video = $("#recordings-video");
  video.pause();
  video.removeAttribute("src");
  video.load();
  if (recordingUrl) URL.revokeObjectURL(recordingUrl);
  recordingUrl = null;
}
window.openRecordings = (id) => {
  stopRecording();
  recordingEntity = id;
  const entity = devicesCache.flatMap((d) => d.entities).find((e) => e.id === id);
  $("#recordings-title").textContent = `📼 Xem lại ${entity?.name || "camera"}`;
  const today = new Date();
  $("#recordings-day").value = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, "0"), String(today.getDate()).padStart(2, "0")].join("-");
  $("#recordings-list").replaceChildren();
  $("#recordings-modal").classList.remove("hidden");
  searchRecordings();
};
async function searchRecordings() {
  stopRecording();
  const id = recordingEntity, day = $("#recordings-day").value;
  const list = $("#recordings-list");
  list.replaceChildren();
  $("#recordings-status").textContent = "Đang tìm bản ghi…";
  try {
    const result = await api(`/entities/${id}/nvr-recordings?day=${encodeURIComponent(day)}`);
    if (id !== recordingEntity || day !== $("#recordings-day").value) return;
    for (const item of result.items) list.add(new Option(`${item.start} → ${item.end}`, item.id));
    $("#recordings-status").textContent = result.items.length
      ? `${result.items.length} đoạn ghi${result.truncated ? " (danh sách đã giới hạn)" : ""}. Chọn đoạn cần xem.`
      : "Không tìm thấy bản ghi trong ngày này.";
  } catch (err) { $("#recordings-status").textContent = `Không tìm được bản ghi: ${err.message}`; }
}
$("#recordings-search").onclick = searchRecordings;
$("#recordings-close").onclick = () => {
  recordingEntity = null;
  stopRecording();
  $("#recordings-modal").classList.add("hidden");
};
$("#recordings-play").onclick = async () => {
  const id = recordingEntity, record = $("#recordings-list").value;
  if (!record) { toast("Hãy chọn đoạn ghi"); return; }
  stopRecording();
  const controller = recordingAbort = new AbortController();
  const video = $("#recordings-video");
  const mime = 'video/mp4; codecs="avc1.42E01F, mp4a.40.2"';
  if (!window.MediaSource || !MediaSource.isTypeSupported(mime)) {
    $("#recordings-status").textContent = "Trình duyệt không hỗ trợ phát lại định dạng này.";
    return;
  }
  try {
    $("#recordings-status").textContent = "Đang mở bản ghi…";
    const media = new MediaSource();
    recordingUrl = URL.createObjectURL(media);
    video.src = recordingUrl;
    await new Promise((resolve, reject) => {
      media.addEventListener("sourceopen", resolve, { once: true });
      controller.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    });
    const buffer = media.addSourceBuffer(mime);
    const response = await fetch(`/api/entities/${id}/nvr-recordings/${encodeURIComponent(record)}/video`, {
      headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
    });
    if (!response.ok || !response.body) throw new Error(`Máy chủ trả về ${response.status}`);
    const reader = response.body.getReader();
    let started = false;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      await new Promise((resolve, reject) => {
        const cleanup = () => { buffer.removeEventListener("updateend", onDone); buffer.removeEventListener("error", onError); };
        const onDone = () => { cleanup(); resolve(); };
        const onError = () => { cleanup(); reject(new Error("Không giải mã được video")); };
        buffer.addEventListener("updateend", onDone);
        buffer.addEventListener("error", onError);
        buffer.appendBuffer(value);
      });
      if (!started) { started = true; video.play().catch(() => {}); $("#recordings-status").textContent = "Đang phát bản ghi."; }
    }
    if (!started) throw new Error("Đầu thu không trả về video");
    if (media.readyState === "open") media.endOfStream();
  } catch (err) {
    if (err.name !== "AbortError") $("#recordings-status").textContent = `Không phát được bản ghi: ${err.message}`;
  }
};

async function renderDevices() {
  const el = $("#tab-devices");
  el.innerHTML = `<div class="card muted">Đang tải thiết bị…</div>`;
  const [devices, rooms] = await Promise.all([api("/devices"), api("/rooms"), loadFloors()]);
  devicesCache = devices;
  roomsCache = rooms;

  if (!devices.length) {
    el.innerHTML = `<div class="card muted">Chưa có thiết bị nào.<br>
      <span class="small">Vào tab <b>Quét mạng</b> để quét và thêm thiết bị, hoặc dùng nút "➕ Thêm tay" ở đó.</span></div>`;
    return;
  }

  // cầu dao đo điện = 1 phần cứng 2 thực thể (công tắc + cảm biến V/kW):
  // gộp số đo vào dòng công tắc, bỏ dòng cảm biến riêng
  const meterByDev = new Map();
  for (const d of devices) {
    if (!d.entities.some((e) => e.entity_type === "switch" || e.entity_type === "light")) continue;
    for (const e of d.entities) {
      if (e.entity_type === "sensor") meterByDev.set(d.id, meterText(safeJson(e.state)));
    }
  }
  // one row per entity ("thiết bị" người dùng thấy), grouped theo phòng hiệu dụng
  // (phòng của thực thể nếu có, không thì theo thiết bị gốc)
  const items = [];
  for (const d of devices) for (const e of d.entities) {
    if (e.entity_type === "sensor" && meterByDev.has(d.id)) continue;
    // TV vision is a camera-derived state, not another physical device.
    const details = safeJson(e.driver_data);
    if (e.entity_type === "sensor" && details.vision && details.model === "TiVi") continue;
    items.push([e, d]);
  }
  const byRoom = new Map();
  for (const it of items) {
    const rid = it[0].room_id ?? it[1].room_id ?? null;
    if (!byRoom.has(rid)) byRoom.set(rid, []);
    byRoom.get(rid).push(it);
  }

  const entityRow = ([e, d]) => {
    const meter = meterByDev.get(d.id);
    const meterLine = meter && (e.entity_type === "switch" || e.entity_type === "light")
      ? ` · <b>${meter}</b>` : "";
    const ptzBtn = e.entity_type === "camera"
      ? `<button class="small-btn" onclick="openPtzModal(${e.id})" title="Góc quay camera">🎯</button>` : "";
    const recordingBtn = e.entity_type === "camera"
      ? `<button class="small-btn" onclick="openRecordings(${e.id})" title="Xem lại bản ghi">📼</button>` : "";
    const tvBtn = d.driver === "androidtv"
      ? `<button class="small-btn" onclick="openTvModal(${e.id})" title="Điều khiển TV">📺</button>` : "";
    return `<div class="entity">
        <div style="flex:1;min-width:0">
          <div class="name">${esc(e.name)} <span class="badge">${typeVi(e.entity_type)}</span></div>
          <div class="sub">${esc(d.name)}${d.host ? " · " + esc(d.host) : ""}${meterLine}${e.aliases ? " · bí danh: " + esc(e.aliases) : ""}</div>
        </div>
        <div class="row">
          ${ptzBtn}
          ${recordingBtn}
          ${tvBtn}
          <button class="small-btn" onclick="openEditModal(${e.id})" title="Sửa tên, phòng, thiết bị con">✏️</button>
          <button class="small-btn danger" onclick="delEntity(${e.id})">✕</button>
        </div>
      </div>`;
  };

  // cột theo tầng như dashboard
  const groups = new Map();
  for (const r of rooms) {
    if (!byRoom.has(r.id)) continue;
    const f = r.floor || "";
    if (!groups.has(f)) groups.set(f, []);
    groups.get(f).push(r);
  }
  const order = [
    ...floorNames().filter((f) => groups.has(f)),
    ...[...groups.keys()].filter((f) => f && !floorNames().includes(f)).sort(),
    ...(groups.has("") ? [""] : []),
  ];
  const columns = order.map((floor) => {
    const cards = groups.get(floor).map((r) =>
      `<div class="card"><h2>🚪 ${esc(r.name)}</h2>${byRoom.get(r.id).map(entityRow).join("")}</div>`
    ).join("");
    const heading = floor ? `🏢 ${esc(floor)}` : "🏢 Chưa xếp tầng";
    return `<div class="floor-col"><h3 class="floor-heading">${heading}</h3>${cards}</div>`;
  }).join("");
  const unassigned = (byRoom.get(null) || []);
  const unassignedCol = unassigned.length
    ? `<div class="floor-col"><h3 class="floor-heading">📦 Chưa gán phòng</h3>
         <div class="card">${unassigned.map(entityRow).join("")}</div></div>` : "";

  el.innerHTML = `
    <div class="row" style="margin-bottom:14px">
      <span class="small muted">Nhấn ✏️ để sửa tên, phòng (và thiết bị con với điều khiển). Thêm thiết bị mới ở tab "Quét mạng".</span>
    </div>
    <div class="floor-columns">${columns}${unassignedCol}</div>`;
}

window.delEntity = async (id) => {
  const d = devicesCache.find((x) => x.entities.some((e) => e.id === id));
  const e = d && d.entities.find((x) => x.id === id);
  if (e && e.entity_type === "controller") {
    // xóa hub = xóa cả thiết bị con gắn với nó
    const n = d.entities.length - 1;
    if (!confirm(n ? `Xóa '${e.name}' sẽ xóa luôn ${n} thiết bị con?` : `Xóa '${e.name}'?`)) return;
    await api(`/devices/${d.id}`, { method: "DELETE" });
  } else {
    if (!confirm(`Xóa '${e ? e.name : id}'?`)) return;
    await api(`/entities/${id}`, { method: "DELETE" });
  }
  renderDevices();
};

// ---------------------------------------------------------------- manual device modal

let modalCtx = {}; // {discoveredId?: number}

window.openDeviceModal = async (ctx = {}) => {
  modalCtx = ctx;
  $("#m-title").textContent = ctx.discoveredId ? "➕ Thêm thiết bị (từ kết quả quét)" : "➕ Thêm thiết bị thủ công";
  $("#m-name").value = ctx.name || "";
  $("#m-host").value = ctx.host || "";
  $("#m-driver").value = ctx.driver || "broadlink";
  $("#m-mac").value = "";
  $("#m-tuya-id").value = "";
  $("#m-tuya-key").value = "";
  $("#m-rtsp").value = "";
  $("#m-error").textContent = "";
  $("#m-newroom").checked = false;
  $("#m-newroom-wrap").classList.add("hidden");
  $("#m-newroom-name").value = "";

  const [rooms, floors] = await Promise.all([api("/rooms").catch(() => []), loadFloors()]);
  $("#m-room").innerHTML = roomSelectOptions(rooms, ctx.room_id ?? null);
  $("#m-newroom-floor").innerHTML = floorOptions("");

  $("#device-modal").classList.remove("hidden");
  $("#m-name").focus();
};

function toggleDriverFields() {
  const driver = $("#m-driver").value;
  $$(".driver-field").forEach((el) => el.classList.add("hidden"));
  $$(`.driver-field.df-${driver}`).forEach((el) => el.classList.remove("hidden"));
}
$("#m-driver").addEventListener("change", toggleDriverFields);
$("#m-newroom").addEventListener("change", () =>
  $("#m-newroom-wrap").classList.toggle("hidden", !$("#m-newroom").checked));
$("#m-cancel").onclick = () => $("#device-modal").classList.add("hidden");

$("#m-save").onclick = async () => {
  const err = $("#m-error");
  err.textContent = "";
  const name = $("#m-name").value.trim();
  const driver = $("#m-driver").value;
  const host = $("#m-host").value.trim();
  if (!name) { err.textContent = "Nhập tên thiết bị"; return; }
  if ((driver === "broadlink" || driver === "tuya" || driver === "cozylife" || driver === "onvif" || driver === "androidtv" || driver === "senergy") && !host) {
    err.textContent = "Thiết bị loại này cần địa chỉ IP"; return;
  }
  try {
    // room: existing or create new (with floor) on the fly
    let roomId = +$("#m-room").value || null;
    if ($("#m-newroom").checked) {
      const roomName = $("#m-newroom-name").value.trim();
      if (!roomName) { err.textContent = "Nhập tên phòng mới"; return; }
      const room = await api("/rooms", {
        method: "POST",
        body: JSON.stringify({ name: roomName, floor: $("#m-newroom-floor").value }),
      });
      roomId = room.id;
    }

    const extra = {};
    if (driver === "tuya") {
      const id = $("#m-tuya-id").value.trim();
      const key = $("#m-tuya-key").value.trim();
      if (!id || !key) { err.textContent = "Tuya cần Device ID và Local key"; return; }
      extra.id = id; extra.key = key; extra.ver = "3.3";
    }
    if (driver === "broadlink" && $("#m-mac").value.trim()) extra.mac = $("#m-mac").value.trim();
    if (driver === "onvif" && $("#m-rtsp").value) extra.rtsp_password = $("#m-rtsp").value;

    const result = await api("/devices", {
      method: "POST",
      body: JSON.stringify({ name, driver, host, mac: extra.mac || "", room_id: roomId, extra }),
    });
    if (modalCtx.discoveredId) {
      await api(`/discovery/${modalCtx.discoveredId}`, {
        method: "PATCH",
        body: JSON.stringify({ adopted_device_id: result.id }),
      }).catch(() => {});
    }
    $("#device-modal").classList.add("hidden");
    toast(`Đã thêm "${name}"` + (result.entities.length ? ` (+${result.entities.length} thực thể)` : ""));
    loadTab(currentTab);
  } catch (e) {
    err.textContent = "Lỗi: " + e.message;
  }
};

// ---------------------------------------------------------------- edit device modal

let editCtx = null; // {e, d, removed: Set<childId>}

function childRow(c) {
  const type = c ? c.entity_type : "climate";
  const opt = (v, label) => `<option value="${v}" ${type === v ? "selected" : ""}>${label}</option>`;
  return `<div class="row ec-row" data-id="${c ? c.id : ""}" style="margin-bottom:6px">
    <input class="ec-name" placeholder="Tên (VD: Điều hòa)" style="width:150px" value="${esc(c ? c.name : "")}">
    <select class="ec-type">${opt("switch", "công tắc")}${opt("light", "đèn")}${opt("climate", "điều hòa")}${opt("fan", "quạt")}${opt("media", "loa")}${opt("sensor", "cảm biến")}</select>
    <input class="ec-alias" placeholder="Bí danh (máy lạnh...)" style="width:150px" value="${esc(c ? c.aliases : "")}">
    <button class="small-btn danger" onclick="removeChildRow(this)" title="Xóa thiết bị con">✕</button>
  </div>`;
}

window.openEditModal = async (entityId) => {
  const d = devicesCache.find((x) => x.entities.some((e) => e.id === entityId));
  const e = d && d.entities.find((x) => x.id === entityId);
  if (!e || !d) return;
  const isHub = e.entity_type === "controller";
  editCtx = { e, d, removed: new Set() };
  $("#e-title").textContent = isHub ? "✏️ Sửa điều khiển" : "✏️ Sửa thiết bị";
  $("#e-name").value = e.name;
  $("#e-alias").value = e.aliases || "";
  $("#e-hw").textContent = `Thiết bị gốc: ${d.name}${d.host ? " · " + d.host : ""}`;
  const recordWrap = $("#e-record-wrap");
  $("#e-record-nvr").classList.add("hidden");
  recordWrap.classList.toggle("hidden", e.entity_type !== "camera");
  if (e.entity_type === "camera") {
    const cameraSelect = $("#e-record-camera");
    cameraSelect.innerHTML = `<option>Đang tải…</option>`;
    try {
      const settings = await api(`/entities/${e.id}/recording`);
      if (settings.backend === "nvr") {
        recordWrap.classList.add("hidden");
        $("#e-record-nvr").classList.remove("hidden");
      } else {
      editCtx.recordingCameras = Object.fromEntries(settings.cameras.map((c) => [c.name, c]));
      cameraSelect.innerHTML = settings.cameras.map((c) =>
        `<option value="${esc(c.name)}">${esc(c.name)}</option>`).join("");
      if (!settings.cameras.length) throw new Error("Frigate chưa có camera nào");
      if (settings.camera) cameraSelect.value = settings.camera;
      const selected = settings.cameras.find((c) => c.name === cameraSelect.value);
      $("#e-record-motion").checked = !!selected?.motion_enabled;
      $("#e-record-person").checked = !!selected?.person_enabled;
      $("#e-record-days").value = String(selected?.retention_days || 10);
      $("#e-record-person").disabled = !selected?.person_tracked;
      $("#e-record-person-label").title = selected?.person_tracked
        ? "" : "Bật theo dõi person trong cấu hình Frigate trước";
      updateRecordingInfo();
      }
    } catch (err) {
      cameraSelect.innerHTML = `<option value="">Không tải được</option>`;
      toast("Không tải được cài đặt ghi hình Frigate: " + err.message);
    }
  }
  // TV Android: hiện khu ghép nối (pair 1 lần, TV phải đang bật)
  $("#e-pair-wrap").classList.toggle("hidden", d.driver !== "androidtv");
  if (d.driver === "androidtv") {
    $("#e-pair-code").value = "";
    refreshPairStatus(d.id);
  }
  // hiện phòng hiệu dụng (phòng riêng nếu có, không thì phòng thiết bị gốc);
  // chọn "— theo thiết bị gốc —" để quay lại kế thừa
  const effRoom = e.room_id ?? d.room_id ?? null;
  $("#e-room").innerHTML = isHub
    ? roomSelectOptions(roomsCache, d.room_id)
    : entityRoomOptions(roomsCache, effRoom);
  editCtx.roomInit = +$("#e-room").value || null;
  $("#e-children-wrap").classList.toggle("hidden", !isHub);
  if (isHub) {
    const children = d.entities.filter((x) => x.id !== e.id);
    $("#e-children").innerHTML = children.map(childRow).join("")
      || `<p class="small muted">Chưa có thiết bị con. Bấm "＋ Thiết bị con" để thêm.</p>`;
  }
  $("#edit-modal").classList.remove("hidden");
  $("#e-name").focus();
};

window.removeChildRow = (btn) => {
  const row = btn.parentElement;
  if (row.dataset.id) editCtx.removed.add(+row.dataset.id);
  row.remove();
};

$("#e-add-child").onclick = () => {
  const empty = $("#e-children .small.muted");
  if (empty) empty.remove();
  $("#e-children").insertAdjacentHTML("beforeend", childRow(null));
};

// --- ghép nối TV Android (modal sửa thiết bị) ---
async function refreshPairStatus(deviceId) {
  const el = $("#e-pair-status");
  if (!el) return;
  el.textContent = "Đang kiểm tra…";
  try {
    const st = await api(`/devices/${deviceId}/pair`);
    el.innerHTML = st.connected
      ? `<span class="badge on">đã ghép nối</span> <span class="small">${esc(st.model || "TV")}${st.is_on != null ? " · đang " + (st.is_on ? "bật" : "tắt") : ""}</span>`
      : st.reachable
        ? `<span class="badge off">chưa ghép nối</span> <span class="small">TV đang bật (${esc(st.tv_name || "?")}) — sẵn sàng ghép nối</span>`
        : `<span class="badge off">không thấy TV</span> <span class="small">kiểm tra TV đang bật, cùng mạng với server</span>`;
  } catch (err) {
    el.textContent = "Lỗi: " + err.message;
  }
}

$("#e-pair-start").onclick = async () => {
  const btn = $("#e-pair-start");
  btn.disabled = true;
  btn.textContent = "Đang gửi…";
  try {
    await api(`/devices/${editCtx.d.id}/pair/start`, { method: "POST", body: "{}" });
    toast("TV đang hiện mã ghép nối — nhập mã rồi bấm ✓ Hoàn tất");
    $("#e-pair-code").focus();
  } catch (err) {
    toast("Lỗi: " + err.message);
  }
  btn.disabled = false;
  btn.textContent = "Bắt đầu ghép nối";
};

$("#e-pair-finish").onclick = async () => {
  const code = $("#e-pair-code").value.trim();
  if (!code) { $("#e-pair-code").focus(); return; }
  try {
    const res = await api(`/devices/${editCtx.d.id}/pair/finish`, {
      method: "POST", body: JSON.stringify({ code }),
    });
    toast("Đã ghép nối " + (res.model || "TV") + " ✅");
    $("#e-pair-code").value = "";
    refreshPairStatus(editCtx.d.id);
  } catch (err) {
    toast("Lỗi: " + err.message + " — bấm \"Bắt đầu ghép nối\" rồi thử mã mới");
    refreshPairStatus(editCtx.d.id);
  }
};
$("#e-cancel").onclick = () => $("#edit-modal").classList.add("hidden");
$("#e-record-camera").onchange = () => {
  const camera = editCtx?.recordingCameras?.[$("#e-record-camera").value];
  if (!camera) return;
  $("#e-record-motion").checked = !!camera.motion_enabled;
  $("#e-record-person").checked = !!camera.person_enabled;
  $("#e-record-days").value = String(camera.retention_days || 10);
  $("#e-record-person").disabled = !camera.person_tracked;
  $("#e-record-person-label").title = camera.person_tracked
    ? "" : "Bật theo dõi person trong cấu hình Frigate trước";
  updateRecordingInfo();
};
$("#e-record-motion").onchange = updateRecordingInfo;
$("#e-record-person").onchange = updateRecordingInfo;
$("#e-record-days").onchange = updateRecordingInfo;

function updateRecordingInfo() {
  const camera = editCtx?.recordingCameras?.[$("#e-record-camera").value];
  if (!camera) return;
  const days = $("#e-record-days").value;
  const enabled = [];
  if ($("#e-record-motion").checked) enabled.push("chuyển động");
  if ($("#e-record-person").checked) enabled.push("có người");
  $("#e-record-info").textContent = enabled.length
    ? `Đang chọn lưu ${enabled.join(" và ")} trong ${days} ngày.`
    : "Bật ít nhất một lựa chọn ghi hình.";
}

$("#e-record-save").onclick = async () => {
  const { e } = editCtx;
  const camera = $("#e-record-camera").value;
  if (!camera) { toast("Chọn camera Frigate"); return; }
  const motionEnabled = $("#e-record-motion").checked;
  const personEnabled = $("#e-record-person").checked;
  const retentionDays = Number($("#e-record-days").value);
  if (!motionEnabled && !personEnabled) { toast("Bật ít nhất một lựa chọn ghi hình"); return; }
  const selected = [motionEnabled && "chuyển động", personEnabled && "có người"].filter(Boolean).join(" và ");
  if (!confirm(`Lưu clip theo ${selected} trong ${retentionDays} ngày? Frigate sẽ khởi động lại trong khoảng 1 phút.`)) return;
  const button = $("#e-record-save");
  button.disabled = true;
  try {
    const result = await api(`/entities/${e.id}/recording`, {
      method: "PUT", body: JSON.stringify({
        camera, motion_enabled: motionEnabled, person_enabled: personEnabled,
        retention_days: retentionDays,
      }),
    });
    toast(result.restarting
      ? "Đã lưu chế độ ghi hình; Frigate đang khởi động lại."
      : "Đã lưu cấu hình; hãy khởi động lại Frigate để áp dụng.");
  } catch (err) {
    toast("Lỗi: " + err.message);
  } finally {
    button.disabled = false;
  }
};

$("#ptz-close").onclick = () => { $("#ptz-modal").classList.add("hidden"); renderDevices(); };
$("#ptz-add").onclick = async () => {
  const name = $("#ptz-new-name").value.trim();
  if (!name) { $("#ptz-new-name").focus(); return; }
  await ptzAction("save", 0, name);
  $("#ptz-new-name").value = "";
};

$("#e-save").onclick = async () => {
  const { e, d, removed, roomInit } = editCtx;
  const isHub = e.entity_type === "controller";
  const name = $("#e-name").value.trim();
  const aliases = $("#e-alias").value.trim();
  const roomId = +$("#e-room").value || null;
  const roomChanged = roomId !== roomInit;  // không đụng phòng = giữ nguyên kế thừa
  if (!name) { toast("Nhập tên thiết bị"); return; }
  try {
    const patch = { name, aliases };
    await api(`/entities/${e.id}`, { method: "PATCH", body: JSON.stringify(patch) });
    if (isHub) {
      if (roomChanged) {
        await api(`/devices/${d.id}`, { method: "PATCH", body: JSON.stringify({ room_id: roomId }) });
      }
      for (const id of removed) await api(`/entities/${id}`, { method: "DELETE" });
      for (const row of $$("#e-children .ec-row")) {
        const child = {
          name: row.querySelector(".ec-name").value.trim(),
          entity_type: row.querySelector(".ec-type").value,
          aliases: row.querySelector(".ec-alias").value.trim(),
        };
        if (!child.name) continue;
        if (row.dataset.id) {
          await api(`/entities/${row.dataset.id}`, { method: "PATCH", body: JSON.stringify(child) });
        } else {
          await api(`/devices/${d.id}/entities`, { method: "POST", body: JSON.stringify(child) });
        }
      }
    } else if (roomChanged) {
      await api(`/entities/${e.id}`, { method: "PATCH", body: JSON.stringify({ room_id: roomId }) });
    }
    $("#edit-modal").classList.add("hidden");
    renderDevices();
    toast("Đã lưu");
  } catch (err) {
    toast("Lỗi: " + err.message);
  }
};

$("#e-delete").onclick = async () => {
  const { e, d } = editCtx;
  const isHub = e.entity_type === "controller";
  const n = isHub ? d.entities.length - 1 : 0;
  const msg = isHub && n ? `Xóa '${e.name}' sẽ xóa luôn ${n} thiết bị con?` : `Xóa '${e.name}'?`;
  if (!confirm(msg)) return;
  // hub hoặc thiết bị cuối cùng của phần cứng: xóa cả phần cứng
  if (isHub || d.entities.length === 1) await api(`/devices/${d.id}`, { method: "DELETE" });
  else await api(`/entities/${e.id}`, { method: "DELETE" });
  $("#edit-modal").classList.add("hidden");
  renderDevices();
};

// ---------------------------------------------------------------- discovery

async function renderDiscovery() {
  const el = $("#tab-discovery");
  el.innerHTML = `
    <div class="card">
      <h2>🔎 Quét mạng</h2>
      <div class="row">
        <button class="primary" id="scan-btn" onclick="startScan()">Bắt đầu quét</button>
        <button id="manual-btn" onclick="openDeviceModal()">➕ Thêm tay</button>
        <span id="scan-status" class="muted small"></span>
      </div>
      <p class="small muted">Quét Broadlink, Tuya, mDNS, SSDP, camera ONVIF, Zigbee và ping toàn bộ mạng. Mất ~20-40 giây.<br>
      "Thêm tay" dùng khi quét không thấy: nhập IP, loại thiết bị, tầng/phòng và các thông số khác.</p>
    </div>
    <div id="discovery-list"></div>`;
  refreshDiscovered();
}

async function refreshDiscovered() {
  const list = $("#discovery-list");
  if (!list) return;
  const rows = await api("/discovery").catch(() => []);
  const rooms = await api("/rooms").catch(() => []);

  list.innerHTML = rows.length ? `
    <div class="card"><table>
      <tr><th>Thiết bị</th><th>IP / ID</th><th>Nguồn</th><th>Hãng</th><th></th></tr>
      ${rows.map((r) => {
        const guessedDriver = { broadlink: "broadlink", tuya: "tuya", cozylife: "cozylife", wsdiscovery: "onvif", androidtv: "androidtv", senergy: "senergy" }[r.method] || "generic";
        return `
        <tr>
          <td><b>${esc(r.name || "?")}</b>
            ${r.supported ? `<span class="badge supported">hỗ trợ</span>` : `<span class="badge">chưa hỗ trợ</span>`}
            ${r.adopted_device_id ? `<span class="badge on">đã thêm</span>` : ""}
            <div class="small muted">${esc(r.method)}${r.mac ? " · " + esc(r.mac) : ""}</div></td>
          <td class="small">${esc(r.ip || r.ident)}</td>
          <td class="small">${esc(r.method)}</td>
          <td class="small">${esc(r.brand || "?")}</td>
          <td>
            ${!r.adopted_device_id ? `
            <div class="row">
              <input id="adopt-name-${r.id}" placeholder="Tên" value="${esc(r.name || "")}" style="width:130px">
              <select id="adopt-room-${r.id}">${roomSelectOptions(rooms, null)}</select>
              ${r.method === "tuya" ? `<input id="adopt-key-${r.id}" placeholder="🔑 Local key" style="width:110px">` : ""}
              <button class="small-btn primary" onclick="adopt(${r.id})">Thêm vào hệ thống</button>
              <button class="small-btn" onclick='openDeviceModal({discoveredId:${r.id}, name:${esc(JSON.stringify(r.name || ""))}, host:${esc(JSON.stringify(r.ip || ""))}, driver:"${guessedDriver}"})'>⚙️ Nhập tay</button>
            </div>` : ""}
          </td>
        </tr>`;
      }).join("")}
    </table></div>` : `<div class="card muted">Chưa quét gì. Bấm "Bắt đầu quét", hoặc "Thêm tay" nếu biết IP thiết bị.</div>`;
}

window.startScan = async () => {
  const btn = $("#scan-btn"), status = $("#scan-status");
  btn.disabled = true;
  await api("/discovery/scan", { method: "POST" }).catch((e) => toast(e.message));
  const poll = setInterval(async () => {
    const job = await api("/discovery/scan").catch(() => null);
    if (!job) { clearInterval(poll); return; }
    status.textContent = job.running ? `Đang quét... (${job.methods.join(", ") || "bắt đầu"})` : "Hoàn tất ✅";
    if (!job.running) { clearInterval(poll); btn.disabled = false; refreshDiscovered(); }
  }, 1500);
};

window.adopt = async (id) => {
  const body = {
    name: $(`#adopt-name-${id}`).value.trim() || null,
    room_id: +$(`#adopt-room-${id}`).value || null,
  };
  const keyEl = $(`#adopt-key-${id}`);
  if (keyEl && keyEl.value.trim()) body.local_key = keyEl.value.trim();
  try {
    const res = await api(`/discovery/${id}/adopt`, { method: "POST", body: JSON.stringify(body) });
    toast(res.warning ? "Đã thêm nhưng có cảnh báo: " + res.warning : "Đã thêm thiết bị #" + res.device_id);
    refreshDiscovered();
  } catch (e) { toast("Lỗi: " + e.message + " — thử nút ⚙️ Nhập tay"); }
};

// ---------------------------------------------------------------- voice clients

async function renderVoice() {
  const el = $("#tab-voice");
  const [clients, rooms] = await Promise.all([api("/voice-clients"), api("/rooms")]);

  el.innerHTML = `
    <div class="card">
      <h2>📱 Ghép nối điện thoại</h2>
      <p class="small muted">1. Tạo mã → 2. Mở app trên điện thoại, nhập địa chỉ server + mã → 3. Gán máy vào phòng bên dưới.</p>
      <div class="row">
        <button class="primary" onclick="newPairingCode()">Tạo mã ghép nối</button>
        <span id="pairing-code" class="pairing-code"></span>
        <span class="small muted">Mã dùng 1 lần, hết hạn sau 15 phút.</span>
      </div>
    </div>
    <div class="card">
      <h2>Máy đã ghép nối</h2>
      ${clients.length ? `<table>
        <tr><th>Tên</th><th>Phòng</th><th>Trạng thái</th><th>Lần cuối</th><th></th></tr>
        ${clients.map((c) => `
          <tr>
            <td><b>${esc(c.name)}</b></td>
            <td><select onchange="setClientRoom(${c.id}, this.value)">${roomSelectOptions(rooms, c.room_id)}</select></td>
            <td>${c.online ? '<span class="badge on">đang kết nối</span>' : '<span class="badge">offline</span>'}</td>
            <td class="small muted">${esc(c.last_seen || "-")}</td>
            <td><button class="small-btn danger" onclick="delClient(${c.id})">✕</button></td>
          </tr>`).join("")}
      </table>` : `<p class="muted">Chưa có máy nào.</p>`}
    </div>`;
}

window.newPairingCode = async () => {
  const res = await api("/pairing-codes", { method: "POST" });
  $("#pairing-code").textContent = res.code;
};
window.setClientRoom = async (id, roomId) => {
  await api(`/voice-clients/${id}`, { method: "PATCH", body: JSON.stringify({ room_id: +roomId || null }) });
};
window.delClient = async (id) => {
  if (!confirm("Xóa máy này?")) return;
  await api(`/voice-clients/${id}`, { method: "DELETE" }); renderVoice();
};

// ---------------------------------------------------------------- console
const TIMER_WD = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
function repeatLabel(rep) {
  if (!rep) return "";
  if (rep === "daily") return "mỗi ngày";
  const days = rep.split(",").map(Number).sort((a, b) => a - b);
  if (days.length === 2 && days[0] === 5 && days[1] === 6) return "cuối tuần";
  if (days.length === 5 && days.join("") === "01234") return "T2–T6";
  if (days.length === 1) return "mỗi " + TIMER_WD[days[0]];
  return days.map((d) => TIMER_WD[d]).join("+");
}

async function renderConsole() {
  const el = $("#tab-console");
  const rooms = await api("/rooms");
  const timers = await api("/timers").catch(() => ({ pending: [], recent: [] }));
  el.innerHTML = `
    <div class="card">
      <h2>⌨️ Lệnh văn bản</h2>
      <p class="small muted">Thử như đang nói trong một phòng: "bật đèn", "tắt điều hòa phòng khách", "điều hòa 26 độ", "15 phút nữa nhắc tôi tắt bếp", "mỗi ngày 6 giờ sáng bật đèn phòng khách", "thời tiết hôm nay thế nào".</p>
      <div class="row">
        <select id="cmd-room">${`<option value="">— không phòng —</option>` + rooms.map((r) =>
          `<option value="${r.id}">${esc(roomLabel(r))}</option>`).join("")}</select>
        <input id="cmd-text" placeholder="Nhập lệnh..." style="flex:1; min-width:220px" onkeydown="if(event.key==='Enter')sendCommand()">
        <button class="primary" onclick="sendCommand()">Gửi</button>
      </div>
      <div id="cmd-out" class="console-out muted">Kết quả sẽ hiện ở đây.</div>
    </div>
    <div class="card">
      <h2>⏰ Hẹn giờ (${timers.pending.length} chờ)</h2>
      ${timers.pending.length ? `<table><tr><th>Lúc</th><th>Nhắc</th><th>Lặp lại</th><th>Phòng</th><th></th></tr>
        ${timers.pending.map((t) => `<tr><td>${esc(t.target_at)}</td><td>${t.action ? "⚙️ " : ""}${esc(t.message)}</td>
          <td class="small">${esc(repeatLabel(t.repeat) || "—")}</td>
          <td class="small">${esc(t.room_name || "-")}</td>
          <td><button class="small-btn danger" onclick="cancelTimer(${t.id})">Hủy</button></td></tr>`).join("")}
      </table>` : `<p class="muted small">Không có hẹn giờ nào.</p>`}
      ${timers.recent.length ? `<h3>Gần đây</h3><div class="small muted">${timers.recent.map((t) =>
        `${esc(t.target_at)} · ${esc(t.message)}`).join("<br>")}</div>` : ""}
    </div>`;
}

window.sendCommand = async () => {
  const text = $("#cmd-text").value.trim();
  if (!text) return;
  const out = $("#cmd-out");
  out.classList.remove("muted");
  out.textContent = "…";
  try {
    const res = await api("/command", {
      method: "POST",
      body: JSON.stringify({ text, room_id: +$("#cmd-room").value || null }),
    });
    out.textContent = `Đường dẫn: ${res.engine}\nTrả lời: ${res.reply}` +
      (res.actions?.length ? `\nHành động: ${res.actions.map((a) => JSON.stringify(a)).join(" | ")}` : "");
    setTimeout(renderConsole, 4000);
  } catch (e) { out.textContent = "Lỗi: " + e.message; }
};
window.cancelTimer = async (id) => {
  if (!confirm("Hủy hẹn giờ này?")) return;
  await api(`/timers/${id}`, { method: "DELETE" }); renderConsole();
};

// ---------------------------------------------------------------- events

let eventsDate = "";  // YYYY-MM-DD đang xem; rỗng = hôm nay
let sttAudioUrl = "";
let sttAudioLoading = false;

window.playSttRecording = async (id) => {
  sttAudioLoading = true;
  try {
    const response = await fetch(`/api/stt-recordings/${id}/audio`, {
      headers: { Authorization: "Bearer " + token }, cache: "no-store",
    });
    if (!response.ok) throw new Error("Bản ghi không còn hoặc không thể tải");
    const blob = await response.blob();
    const player = $("#stt-recording-player");
    if (!player) return;
    if (sttAudioUrl) URL.revokeObjectURL(sttAudioUrl);
    sttAudioUrl = URL.createObjectURL(blob);
    player.src = sttAudioUrl;
    await player.play();
  } catch (e) { toast(e.message); }
  finally { sttAudioLoading = false; }
};

const localDateStr = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

window.setEventsDate = (delta) => {
  const [y, m, d] = eventsDate.split("-").map(Number);
  eventsDate = localDateStr(new Date(y, m - 1, d + delta));
  document.activeElement?.blur();
  renderEvents(true);
};

window.onEventsDatePick = (value) => {
  eventsDate = value;
  document.activeElement?.blur();
  renderEvents(true);
};

async function renderEvents(force = false) {
  const el = $("#tab-events");
  // đang chọn ngày trên calendar thì đừng vẽ lại (sẽ đóng popup + mất focus)
  const player = $("#stt-recording-player");
  if (!force && (el.contains(document.activeElement) || sttAudioLoading || (player && !player.paused))) return;
  if (!eventsDate) eventsDate = localDateStr();
  const [rows, recordings] = await Promise.all([
    api(`/events?date=${eventsDate}`).catch(() => []),
    api("/stt-recordings").catch(() => []),
  ]);
  const today = localDateStr();
  if (sttAudioUrl) { URL.revokeObjectURL(sttAudioUrl); sttAudioUrl = ""; }
  el.innerHTML = `<div class="card"><h2>🎙 5 lượt nhận dạng giọng nói gần nhất</h2>
    <p class="small muted">Lời nhận dạng gốc và âm thanh gửi vào STT; bản cũ tự xóa khi có lượt mới.</p>
    ${recordings.length ? `<table><tr><th>Thời gian</th><th>Nguồn / model</th><th>Lời nhận dạng</th><th>Nghe lại</th></tr>
      ${recordings.map((r) => `<tr><td class="small muted">${esc(r.ts.replace("T", " ").slice(0, 19))}</td>
        <td>${esc(r.source)} · ${esc(r.engine)}</td><td>${esc(r.transcript || "(không nhận dạng được)")}</td>
        <td><button class="small-btn" onclick="playSttRecording(${r.id})">▶ Nghe</button></td></tr>`).join("")}</table>
      <audio id="stt-recording-player" controls style="width:100%;margin-top:10px"></audio>`
      : "<p class='muted'>Chưa có bản ghi nào.</p>"}</div>
    <div class="card"><h2>📜 Nhật ký ${eventsDate === today ? "(hôm nay)" : ""}</h2>
    <div class="row" style="margin-bottom:10px">
      <button class="small-btn" onclick="setEventsDate(-1)">◀</button>
      <input type="date" value="${eventsDate}" onchange="onEventsDatePick(this.value)" style="width:170px">
      <button class="small-btn" onclick="setEventsDate(1)">▶</button>
      ${eventsDate !== today ? `<button class="small-btn" onclick="onEventsDatePick('${today}')">Hôm nay</button>` : ""}
      <span class="small muted">${rows.length} dòng</span>
    </div>
    ${rows.length ? `<table><tr><th>Giờ</th><th>Nguồn</th><th>Nội dung</th></tr>
      ${rows.map((r) => `<tr><td class="small muted" style="white-space:nowrap">${esc(r.ts.slice(11, 19))}</td>
        <td><span class="badge ${r.level === "warn" ? "off" : ""}">${esc(r.source)}</span></td>
        <td>${esc(r.message)}</td></tr>`).join("")}</table>` : "<p class='muted'>Không có gì trong ngày này.</p>"}
  </div>`;
}

// ---------------------------------------------------------------- settings

const toggle = (id, checked, label) => `
  <label class="setting-toggle">
    <input type="checkbox" id="${id}" ${checked ? "checked" : ""}>
    <span>${label}</span>
  </label>`;

async function renderSettings() {
  const el = $("#tab-settings");
  const st = await api("/settings").catch(() => null);
  if (!st) { el.innerHTML = `<div class="card muted">Không tải được cài đặt.</div>`; return; }

  el.innerHTML = `
    <div class="card">
      <h2>📡 Kết nối Zigbee (MQTT)</h2>
      ${toggle("s-mqtt", st.mqtt.enabled, "Kết nối Mosquitto / Zigbee2MQTT")}
      <p class="small muted">Chỉ bật khi đã cài Mosquitto + Zigbee2MQTT (xem docs/setup-windows.md §4).
      Tắt sẽ ngừng thử kết nối và ngừng nhận sensor Zigbee.</p>
      <div class="row">
        <label class="small muted">Broker</label><input id="s-mqtt-host" value="${esc(st.mqtt.host)}" style="width:140px">
        <label class="small muted">Port</label><input id="s-mqtt-port" value="${st.mqtt.port}" style="width:80px">
        <label class="small muted">Topic</label><input id="s-mqtt-topic" value="${esc(st.mqtt.base_topic)}" style="width:150px">
      </div>
    </div>
    <div class="card">
      <h2>🔎 Quét mạng</h2>
      ${toggle("s-scan", st.discovery.network_scan, "Ping toàn bộ mạng khi quét (tìm thiết bị chưa biết)")}
      <div class="row">
        <label class="small muted">Dải mạng</label>
        <input id="s-subnet" value="${esc(st.discovery.subnet)}" placeholder="auto hoặc 192.168.1.0/24" style="width:200px">
      </div>
      <p class="small muted">"auto" = tự dò theo card mạng mặc định. Tắt ping sẽ quét nhanh hơn nhưng chỉ thấy thiết bị phát broadcast.</p>
    </div>
    <div class="card">
      <h2>🌦 Vị trí thời tiết</h2>
      <div class="row">
        <label class="small muted">Vĩ độ</label><input id="s-lat" value="${st.weather.latitude}" style="width:110px">
        <label class="small muted">Kinh độ</label><input id="s-lon" value="${st.weather.longitude}" style="width:110px">
        <span class="small muted">(mở-meteo, miễn phí, không cần key)</span>
      </div>
    </div>
    <div class="card">
      <h2>📺 Màn hình treo tường</h2>
      <div class="row">
        <label class="small muted">PIN Tầng 1</label>
        <input id="s-dpin-floor1" type="password" inputmode="numeric" maxlength="4" placeholder="${st.display.pin_floor1_set ? "•••• (đã đặt)" : "chưa đặt"}" style="width:130px">
        <button class="small-btn danger" onclick="clearDisplayPin('floor1')">Xóa mã</button>
      </div>
      <div class="row">
        <label class="small muted">PIN Admin</label>
        <input id="s-dpin-admin" type="password" inputmode="numeric" maxlength="4" placeholder="${st.display.pin_admin_set ? "•••• (đã đặt)" : "chưa đặt"}" style="width:130px">
        <button class="small-btn danger" onclick="clearDisplayPin('admin')">Xóa mã</button>
      </div>
      <p class="small muted">Mỗi mã gồm 4 số. Để trống để giữ mã hiện tại; quyền chưa đặt mã không thể đăng nhập.</p>
    </div>
    <div class="card">
      <h2>🖥 Server</h2>
      ${toggle("s-mdns", st.server.advertise_mdns, "Thông báo server qua mDNS (app điện thoại tự tìm được) — áp dụng sau khi restart")}
      <p class="small muted">Đang chạy tại <code>http://${esc(st.server.lan_ip)}:${st.server.port}</code> · trang quản trị <code>/admin</code> · màn hiển thị <code>/</code></p>
      <div class="row">
        <label class="small muted">Đổi token quản trị</label>
        <input id="s-token" type="password" placeholder="token mới (≥ 6 ký tự)" style="width:200px">
        <span class="small muted">⚠️ các nơi đang đăng nhập khác sẽ phải nhập token mới.</span>
      </div>
    </div>
    <div class="card">
      <h2>🧹 Dọn dữ liệu tự động</h2>
      <div class="row">
        <label class="small muted">Giữ nhật ký</label>
        <input id="s-retention" type="number" min="1" value="${st.retention.days}" style="width:70px">
        <span class="small muted">ngày</span>
      </div>
      <p class="small muted">Chạy khi khởi động và mỗi ngày: xóa nhật ký cũ hơn số ngày trên,
      mã ghép nối đã dùng/hết hạn quá 1 ngày, hẹn giờ đã xong quá 7 ngày.</p>
    </div>
    <details class="card" ontoggle="if(this.open) renderRooms()">
      <summary id="rooms-summary" style="cursor:pointer;font-weight:600">🏠 Phòng &amp; tầng</summary>
      <div id="rooms-mgmt" style="margin-top:8px"></div>
    </details>
    <button class="primary" onclick="saveSettings()" style="padding:12px 28px">💾 Lưu cài đặt</button>`;
  renderRooms();  // điền số lượng phòng/tầng vào dòng tiêu đề
}

window.saveSettings = async () => {
  for (const role of ["floor1", "admin"]) {
    const pin = $(`#s-dpin-${role}`).value.trim();
    if (pin && !/^\d{4}$/.test(pin)) { toast("Mã PIN phải gồm 4 chữ số"); return; }
  }
  const body = {
    mqtt_enabled: $("#s-mqtt").checked,
    mqtt_host: $("#s-mqtt-host").value.trim() || null,
    mqtt_port: +$("#s-mqtt-port").value || null,
    mqtt_base_topic: $("#s-mqtt-topic").value.trim() || null,
    discovery_network_scan: $("#s-scan").checked,
    discovery_subnet: $("#s-subnet").value.trim() || "auto",
    weather_latitude: parseFloat($("#s-lat").value),
    weather_longitude: parseFloat($("#s-lon").value),
    advertise_mdns: $("#s-mdns").checked,
    retention_days: +$("#s-retention").value || null,
    admin_token: $("#s-token").value.trim() || null,
    display_pin_floor1: $("#s-dpin-floor1").value.trim() || null,
    display_pin_admin: $("#s-dpin-admin").value.trim() || null,
  };
  try {
    const res = await api("/settings", { method: "POST", body: JSON.stringify(body) });
    if (res.admin_token_changed) {
      const tok = $("#s-token").value.trim();
      token = tok;
      localStorage.setItem("sh_token", tok);
    }
    toast(res.changed.length ? "Đã lưu: " + res.changed.join("; ") : "Không có gì thay đổi");
    $("#s-token").value = "";
    $("#s-dpin-floor1").value = "";
    $("#s-dpin-admin").value = "";
  } catch (e) { toast("Lỗi: " + e.message); }
};

window.clearDisplayPin = async (role) => {
  try {
    await api("/settings", { method: "POST", body: JSON.stringify({ [`display_pin_${role}`]: "" }) });
    toast("Đã xóa mã PIN");
    renderSettings();
  } catch (e) { toast("Lỗi: " + e.message); }
};

// ---------------------------------------------------------------- boot

(async () => {
  try {
    await api("/rooms");
    renderDashboard();
  } catch {
    if (token) $("#login-error").textContent = "Token không hợp lệ";
    showLogin();
  }
})();
