// Wall display: dashboard + điều khiển thiết bị sau khi nhập mã PIN.
"use strict";

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- unlock state
// Giữ phiên trên trình duyệt cho đến khi thoát hoặc server khởi động lại.
let unlock = { token: null, role: null };
try {
  unlock = JSON.parse(localStorage.getItem("display_session") || sessionStorage.getItem("display_session")) || unlock;
  if (unlock.token) localStorage.setItem("display_session", JSON.stringify(unlock));
  sessionStorage.removeItem("display_session");
} catch {}
let selectedRole = null;

const unlocked = () => !!unlock.token;

// emoji khóa là emoji màu (vàng) — dùng SVG trắng cho hợp nền tối
const LOCK_SVG = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="4" y="10.5" width="16" height="10.5" rx="2.5"/><path d="M8 10.5V7a4 4 0 1 1 8 0v3.5"/></svg>`;
const UNLOCK_SVG = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="4" y="10.5" width="16" height="10.5" rx="2.5"/><path d="M8 10.5V7a4 4 0 0 1 7.6-1.7"/></svg>`;

function tickUnlock() {
  const ind = $("lock-ind");
  $("display-logout").classList.toggle("hidden", !unlocked());
  if (unlocked()) {
    ind.innerHTML = `${UNLOCK_SVG} ${unlock.role === "floor1" ? "Tầng 1" : "Admin"}`;
    ind.classList.add("on");
  } else {
    ind.innerHTML = LOCK_SVG;
    ind.classList.remove("on");
  }
}

// ---------------------------------------------------------------- clock
const WMO_ICON = (code) => {
  if (code <= 1) return code === 0 ? "☀️" : "🌤️";
  if (code <= 3) return code === 2 ? "⛅" : "☁️";
  if (code <= 48) return "🌫️";
  if (code <= 67) return "🌧️";
  if (code <= 77) return "🌨️";
  if (code <= 82) return "🌦️";
  return "⛈️";
};

// ---------------------------------------------------------------- âm lịch
// Thuật toán lịch âm Việt Nam (bản Hồ Ngọc Đức) — tính thuần toán, không cần
// mạng; chính xác khoảng 1800-2199. Múi giờ Việt Nam UTC+7.

function jdFromDate(dd, mm, yy) {
  const a = Math.floor((14 - mm) / 12);
  const y = yy + 4800 - a, m = mm + 12 * a - 3;
  let jd = dd + Math.floor((153 * m + 2) / 5) + 365 * y + Math.floor(y / 4)
    - Math.floor(y / 100) + Math.floor(y / 400) - 32045;
  if (jd < 2299161) {
    jd = dd + Math.floor((153 * m + 2) / 5) + 365 * y + Math.floor(y / 4) - 32083;
  }
  return jd;
}

function jdToDate(jd) {
  let a, b, c, d, e, m;
  if (jd > 2299160) {
    a = jd + 32044; b = Math.floor((4 * a + 3) / 146097); c = a - Math.floor((b * 146097) / 4);
  } else { b = 0; c = jd + 32082; }
  d = Math.floor((4 * c + 3) / 1461); e = c - Math.floor((1461 * d) / 4);
  m = Math.floor((5 * e + 2) / 153);
  return [e - Math.floor((153 * m + 2) / 5) + 1, m + 3 - 12 * Math.floor(m / 10),
          b * 100 + d - 4800 + Math.floor(m / 10)];
}

function newMoon(k) {
  const T = k / 1236.85, T2 = T * T, T3 = T2 * T, dr = Math.PI / 180;
  let Jd1 = 2415020.75933 + 29.53058868 * k + 0.0001178 * T2 - 0.000000155 * T3;
  Jd1 = Jd1 + 0.00033 * Math.sin((166.56 + 132.87 * T - 0.009173 * T2) * dr);
  const M = 359.2242 + 29.10535608 * k - 0.0000333 * T2 - 0.00000347 * T3;
  const Mpr = 306.0253 + 385.81691806 * k + 0.0107306 * T2 + 0.00001236 * T3;
  const F = 21.2964 + 390.67050646 * k - 0.0016528 * T2 - 0.00000239 * T3;
  let C1 = (0.1734 - 0.000393 * T) * Math.sin(M * dr);
  C1 = C1 + 0.0021 * Math.sin(2 * dr * M);
  C1 = C1 - 0.4068 * Math.sin(Mpr * dr);
  C1 = C1 + 0.0161 * Math.sin(dr * 2 * Mpr);
  C1 = C1 - 0.0004 * Math.sin(dr * 3 * Mpr);
  C1 = C1 + 0.0104 * Math.sin(dr * 2 * F);
  C1 = C1 - 0.0051 * Math.sin(dr * (M + Mpr));
  C1 = C1 - 0.0074 * Math.sin(dr * (M - Mpr));
  C1 = C1 + 0.0004 * Math.sin(dr * (2 * F + M));
  C1 = C1 - 0.0004 * Math.sin(dr * (2 * F - M));
  C1 = C1 - 0.0006 * Math.sin(dr * (2 * F + Mpr));
  C1 = C1 + 0.001 * Math.sin(dr * (2 * F - Mpr));
  C1 = C1 + 0.0005 * Math.sin(dr * (2 * Mpr + M));
  let deltat;
  if (T < -11) {
    deltat = 0.001 + 0.000839 * T + 0.0002261 * T2 - 0.00000845 * T3 - 0.000000081 * T * T3;
  } else {
    deltat = -0.000278 + 0.000265 * T + 0.000262 * T2;
  }
  return Jd1 + C1 - deltat;
}

function sunLongitude(jdn) {
  const T = (jdn - 2451545.0) / 36525, T2 = T * T, dr = Math.PI / 180;
  const M = 357.52910 + 35999.05030 * T - 0.0001559 * T2 - 0.00000048 * T * T2;
  const L0 = 280.46645 + 36000.76983 * T + 0.0003032 * T2;
  let DL = (1.914600 - 0.004817 * T - 0.000014 * T2) * Math.sin(dr * M);
  DL += (0.019993 - 0.000101 * T) * Math.sin(2 * M * dr) + 0.000290 * Math.sin(3 * M * dr);
  let L = (L0 + DL) * dr;
  return L - Math.PI * 2 * Math.floor(L / (Math.PI * 2));
}

function getNewMoonDay(k, timeZone) {
  // làm tròn ngày trăng thiên văn về số nguyên Julian theo giờ địa phương
  return Math.floor(newMoon(k) + 0.5 + timeZone / 24);
}

function getSunLongitude(dayNumber, timeZone) {
  return Math.floor(sunLongitude(dayNumber - 0.5 - timeZone / 24) / Math.PI * 6);
}

function getLunarMonth11(yy, timeZone) {
  const off = jdFromDate(31, 12, yy) - 2415021;
  const k = Math.floor(off / 29.530588853);
  let nm = getNewMoonDay(k, timeZone);
  if (getSunLongitude(nm, timeZone) >= 9) nm = getNewMoonDay(k - 1, timeZone);
  return nm;
}

function getLeapMonthOffset(a11, timeZone) {
  const k = Math.floor((a11 - 2415021.076998695) / 29.530588853 + 0.5);
  let last = 0, i = 1, arc = getSunLongitude(getNewMoonDay(k + i, timeZone), timeZone);
  do {
    last = arc; i++;
    arc = getSunLongitude(getNewMoonDay(k + i), timeZone);
  } while (arc !== last && i < 14);
  return i - 1;
}

function solar2Lunar(dd, mm, yy, timeZone) {
  const dayNumber = jdFromDate(dd, mm, yy);
  const k = Math.floor((dayNumber - 2415021.076998695) / 29.530588853);
  let monthStart = getNewMoonDay(k + 1, timeZone);
  if (monthStart > dayNumber) monthStart = getNewMoonDay(k, timeZone);
  let a11 = getLunarMonth11(yy, timeZone), b11 = a11, lunarYear;
  if (a11 >= monthStart) {
    lunarYear = yy; a11 = getLunarMonth11(yy - 1, timeZone);
  } else {
    lunarYear = yy + 1; b11 = getLunarMonth11(yy + 1, timeZone);
  }
  const lunarDay = dayNumber - monthStart + 1;
  const diff = Math.floor((monthStart - a11) / 29);
  let lunarLeap = 0, lunarMonth = diff + 11;
  if (b11 - a11 > 365) {
    const leapDiff = getLeapMonthOffset(a11, timeZone);
    if (diff >= leapDiff) {
      lunarMonth = diff + 10;
      if (diff === leapDiff) lunarLeap = 1;
    }
  }
  if (lunarMonth > 12) lunarMonth -= 12;
  if (lunarMonth >= 11 && diff < 4) lunarYear -= 1;
  return [lunarDay, lunarMonth, lunarYear, lunarLeap];
}

const CAN = ["Giáp", "Ất", "Bính", "Đinh", "Mậu", "Kỷ", "Canh", "Tân", "Nhâm", "Quý"];
const CHI = ["Tý", "Sửu", "Dần", "Mão", "Thìn", "Tỵ", "Ngọ", "Mùi", "Thân", "Dậu", "Tuất", "Hợi"];

function lunarText(now) {
  const [ld, lm, ly, leap] = solar2Lunar(now.getDate(), now.getMonth() + 1, now.getFullYear(), 7);
  return `Âm lịch: ${ld} tháng ${lm}${leap ? " (nhuận)" : ""} năm ${CAN[(ly + 6) % 10]} ${CHI[(ly + 8) % 12]}`;
}

function tick() {
  const now = new Date();
  // giờ kiểu 12h kèm buổi: 5–11 Sáng, 12–13 Trưa, 14–17 Chiều, còn lại Tối
  const hour = now.getHours();
  const h12 = hour % 12 || 12;
  const buoi = hour < 12 ? "Sáng" : hour < 14 ? "Trưa" : hour < 18 ? "Chiều" : "Tối";
  $("clock").innerHTML =
    `${h12}:${String(now.getMinutes()).padStart(2, "0")} <span class="clock-buoi">${buoi}</span>`;
  $("dateline").textContent = now.toLocaleDateString("vi-VN", {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
  });
  $("dateline-lunar").textContent = lunarText(now);
  tickUnlock();
}
tick();
setInterval(tick, 1000);

$("fullscreen").onclick = () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen();
};

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// ---------------------------------------------------------------- data
let lastData = { rooms: [] };

async function refresh() {
  let data;
  const token = unlock.token;
  try {
    const resp = await fetch("/api/display", { cache: "no-store", headers: token ? { "X-Display-Token": token } : {} });
    if (token !== unlock.token) return;
    if (resp.status === 401) {
      unlock = { token: null, role: null }; localStorage.removeItem("display_session");
      closeCam(); $("ctrl-overlay").classList.add("hidden"); tickUnlock(); showRoles();
      return refresh();
    }
    if (!resp.ok) throw new Error(resp.status);
    data = await resp.json();
    if (token !== unlock.token) return;
    lastData = data;
  } catch {
    return; // giữ dữ liệu cũ trên màn hình; thử lại chu kỳ sau
  }

  // weather
  const w = data.weather;
  if (w) {
    $("w-icon").textContent = WMO_ICON(w.code);
    $("w-temp").textContent = `${w.temperature}°`;
    $("w-cond").textContent = w.condition.replace(/^./, (c) => c.toUpperCase());
    $("w-wind").textContent = w.wind;
    $("w-hum").textContent = w.humidity;
    $("w-rain").textContent = w.rain_prob ?? "–";
    $("w-max").textContent = `↑ ${w.temp_max}°`;
    $("w-min").textContent = `↓ ${w.temp_min}°`;
    // dự báo ngày mai / mốt — icon + min/max, chú thích khi rê chuột
    (w.forecast || []).forEach((d, i) => {
      const ic = $(`w-fc${i + 1}`);
      if (!ic) return;
      ic.textContent = WMO_ICON(d.code);
      ic.title = d.condition.replace(/^./, (c) => c.toUpperCase());
      $(`w-fc${i + 1}-max`).textContent = `↑ ${d.temp_max}°`;
      $(`w-fc${i + 1}-min`).textContent = `↓ ${d.temp_min}°`;
    });
  } else {
    $("w-cond").textContent = "không lấy được thời tiết";
  }

  // cảnh báo điện lưới: tắt = đỏ; bật mà Vol < 200 = vàng
  const gw = $("grid-warn"), gt = $("grid-warn-text"), g = data.grid;
  if (g && g.on == null) {
    gt.textContent = "Chưa có dữ liệu điện lưới";
    gw.className = "grid-warn yellow";
  } else if (g && g.on === false) {
    gt.textContent = "Mất điện lưới";
    gw.className = "grid-warn red";
  } else if (g && g.on && g.low_voltage) {
    gt.textContent = `Điện yếu (${Math.round(g.voltage)}V)`;
    gw.className = "grid-warn yellow";
  } else {
    gw.className = "grid-warn hidden";
  }

  // card điện năng: tiêu thụ / điện mặt trời / pin
  renderSolar(data.solar);

  renderRooms(data.rooms);
  renderTimers(data.timers);
}

// ---------------------------------------------------------------- room cards
// icon SVG (1em: co theo font-size như emoji) — quạt 3 cánh, loa bookshelf
const FAN_SVG = `<svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.827 16.379a6.082 6.082 0 0 1-8.618-7.002l5.412 1.45a6.082 6.082 0 0 1 7.002-8.618l-1.45 5.412a6.082 6.082 0 0 1 8.618 7.002l-5.412-1.45a6.082 6.082 0 0 1-7.002 8.618l1.45-5.412Z"/><path d="M12 12v.01"/></svg>`;
const SWITCH_SVG = `<svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="3"/><rect x="8" y="6" width="8" height="12" rx="1"/><path d="M8 12h8"/></svg>`;
const SPEAKER_SVG = `<svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="2" width="14" height="20" rx="1.5"/><circle cx="12" cy="8" r="3"/><circle cx="12" cy="16" r="1.6"/></svg>`;
const SNOW_SVG = `<svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="2" x2="22" y1="12" y2="12"/><line x1="12" x2="12" y1="2" y2="22"/><path d="m20 16-4-4 4-4"/><path d="m4 8 4 4-4 4"/><path d="m16 4-4 4-4-4"/><path d="m8 20 4-4 4 4"/></svg>`;
const DROPLET_SVG = `<svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z"/></svg>`;
const VIDEO_SVG = `<svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m22 8-6 4 6 4V8Z"/><rect x="2" y="6" width="14" height="12" rx="2"/></svg>`;
const TV_SVG = `<svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="15" rx="2"/><path d="m17 2-5 5-5-5"/></svg>`;
const TYPE_ICON = { light: "💡", switch: SWITCH_SVG, climate: SNOW_SVG, fan: FAN_SVG, media: SPEAKER_SVG, camera: VIDEO_SVG };
// TV Android và loa cùng là media — icon khác nhau theo driver
const entityIcon = (e) =>
  (e.type === "media" && e.driver === "androidtv" ? TV_SVG : TYPE_ICON[e.type]) || "🔘";

// thiết bị IR không phản hồi trạng thái thật — chỉ hiện tên, không hiện bật/tắt
// (camera: trạng thái online do scheduler poll socket RTSP)
function chipState(e) {
  if (e.driver === "broadlink") return e.type === "switch" ? "không rõ" : "";
  if (e.type === "switch" &&
      (!e.state || !["on", "off"].includes(e.state.state))) return "không rõ";
  if (e.type === "climate") {
    const on = e.state && e.state.state === "on";
    return on && e.state.temperature != null ? `${e.state.temperature}°` : "đang tắt";
  }
  if (e.driver === "androidtv" && e.state && e.state.state === "on")
    return e.state.app || "đang bật";  // TV Android: hiện app đang xem
  return e.state && e.state.state === "on" ? "đang bật" : "đang tắt";
}

function renderRooms(rooms) {
  const el = $("room-grid");
  if (!rooms.length) {
    el.innerHTML = `<p class="muted">Chưa có phòng nào có thiết bị.</p>`;
    return;
  }
  // mặc định 1 cột rộng (span cả vùng phải); chỉ khi không đủ chỗ dọc mới tách 2 cột
  el.classList.remove("two");
  el.classList.add("one");
  el.innerHTML = rooms.map((r) => `
    <div class="room-card card">
      <div class="room-head">
        <div>
          <span class="room-name">${esc(r.name)}</span>
          ${r.floor ? `<span class="badge">${esc(r.floor)}</span>` : ""}
        </div>
        <div class="room-env">
          ${r.temperature != null ? `<span class="room-temp">${r.temperature}°</span>` : ""}
          ${r.humidity != null ? (() => {
            // 40–70% là thoải mái; ngoài khoảng (khô quá/ẩm quá) là xấu -> đỏ
            const bad = r.humidity < 40 || r.humidity > 70;
            return `<span class="room-hum">${DROPLET_SVG} <b${bad ? ' class="bad"' : ''}>${r.humidity}<sup>%</sup></b></span>`;
          })() : ""}
        </div>
      </div>
      <div class="chip-row">
        ${(r.entities || []).map((e) => {
          const ctl = e.controllable ? " ctl" : "";
          const on = !!(e.state && e.state.state === "on");
          // camera đang bật: bấm mở popup xem video
          const cam = e.type === "camera" && on ? " cam" : "";
          const ir = e.driver === "broadlink" ? `<span class="ir-tag">IR</span>` : "";
          const st = chipState(e);
          return `<div class="chip${ctl}${cam}${on ? " on" : ""}" data-ent="${e.id}">
            <span class="chip-ic">${entityIcon(e)}</span>
            <span class="chip-body">
              <span class="chip-name">${esc(e.name)}${ir}</span>
              ${st ? `<span class="chip-st">${st}</span>` : ""}
            </span>
          </div>`;
        }).join("") || `<span class="muted small">phòng chưa có thiết bị điều khiển</span>`}
      </div>
    </div>`).join("");
  el.querySelectorAll(".chip.ctl").forEach((c) =>
    c.addEventListener("click", () => openCtrl(+c.dataset.ent)));
  el.querySelectorAll(".chip.cam").forEach((c) =>
    c.addEventListener("click", () => openCam(+c.dataset.ent)));
  // đo sau khi DOM có thật: card phòng tràn khỏi màn hình thì chuyển 2 cột
  requestAnimationFrame(() => {
    const top = el.getBoundingClientRect().top;
    if (window.matchMedia("(min-width: 769px)").matches && top > 0 && el.scrollHeight > window.innerHeight - top - 24) {
      el.classList.replace("one", "two");
    }
  });
}

function findEntity(id) {
  for (const r of lastData.rooms) {
    const e = (r.entities || []).find((x) => x.id === id);
    if (e) return { e, r };
  }
  return { e: null, r: null };
}

// ---------------------------------------------------------------- PIN unlock
// Nhập PIN một lần sau khi chọn quyền; phiên không tự hết hạn theo thời gian.
function showPin() {
  if (!selectedRole) { showRoles(); return; }
  $("pin-error").textContent = "";
  $("pin-input").value = "";
  $("role-options").classList.add("hidden");
  $("pin-row").classList.remove("hidden");
  $("pin-title").textContent = selectedRole === "floor1" ? "Quyền Tầng 1" : "Quyền Admin";
  $("pin-sub").textContent = "Nhập mã PIN 4 số cho quyền này";
  $("pin-overlay").classList.remove("hidden");
  $("pin-input").focus();
}

async function tryPin() {
  const pin = $("pin-input").value.trim();
  if (!/^\d{4}$/.test(pin)) {
    $("pin-error").textContent = "Mã gồm 4 chữ số";
    return;
  }
  try {
    const resp = await fetch("/api/display/unlock", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin, role: selectedRole }),
    });
    if (!resp.ok) {
      const d = await resp.json().catch(() => ({}));
      $("pin-error").textContent = d.detail || "Mã PIN không đúng";
      $("pin-input").value = "";
      $("pin-input").focus();
      return;
    }
    const d = await resp.json();
    unlock = { token: d.token, role: selectedRole };
    localStorage.setItem("display_session", JSON.stringify(unlock));
    $("pin-overlay").classList.add("hidden");
    tickUnlock();
    refresh();
  } catch {
    $("pin-error").textContent = "Không kết nối được";
  }
}

$("pin-input").addEventListener("input", () => {
  // đủ 4 số là tự xác nhận, không cần bấm nút
  if ($("pin-input").value.length === 4) tryPin();
});
$("pin-input").addEventListener("keydown", (ev) => { if (ev.key === "Enter") tryPin(); });
$("pin-clear").onclick = () => {
  $("pin-input").value = "";
  $("pin-error").textContent = "";
  $("pin-input").focus();
};
function showRoles() {
  selectedRole = null;
  $("pin-title").textContent = "Chọn quyền xem";
  $("pin-sub").textContent = "Chọn quyền để xem phòng và điều khiển thiết bị";
  $("pin-error").textContent = "";
  $("pin-row").classList.add("hidden");
  $("role-options").classList.remove("hidden");
  $("pin-overlay").classList.remove("hidden");
}
$("role-options").querySelectorAll("button").forEach((button) => {
  button.onclick = () => { selectedRole = button.dataset.role; showPin(); };
});
$("pin-close").onclick = () => { if (selectedRole) showRoles(); else $("pin-overlay").classList.add("hidden"); };
$("display-logout").onclick = () => {
  const token = unlock.token;
  unlock = { token: null, role: null };
  localStorage.removeItem("display_session");
  closeCam(); $("ctrl-overlay").classList.add("hidden");
  tickUnlock(); refresh(); showRoles();
  fetch("/api/display/logout", { method: "POST", headers: { "X-Display-Token": token } }).catch(() => {});
};

// ---------------------------------------------------------------- control panel
// Bảng điều khiển kiểu remote: nút tròn, chức năng chính to ở trên,
// chức năng khác nhỏ hơn và giấu sau nút "⋯ Thêm".
let ctrlTemp = 26;
let ctrlFan = "";    // mức quạt đang chọn (điều hòa)
let ctrlMode = "cool";

// icon rỗng = chỉ chữ, không hiện icon
const BTN_ICON = {
  swing: ["", "Xoay"], fan_mode: ["", "Tốc độ"],
  volume_up: ["🔊", "To hơn"], volume_down: ["🔉", "Nhỏ hơn"], mute: ["🔇", "Tắt tiếng"],
  home: ["🏠", "Màn hình chính"], back: ["◀", "Quay lại"], pause: ["⏯", "Tạm dừng"],
};
const FANS = [["quiet", "Yên lặng"], ["low", "Thấp"], ["mid", "Vừa"], ["high", "Cao"], ["auto", "Tự động"]];
const MODES = [["cool", "Lạnh"], ["dry", "Khô"], ["fan_only", "Gió"], ["heat_cool", "Ổn"]];

function ctrlBody(e) {
  let main = "";
  let more = "";
  if (e.type === "climate") {
    // nhiệt/quạt hiển thị theo lần chỉnh cuối (state) — không còn mặc định riêng
    ctrlTemp = (e.state && e.state.temperature) || 26;
    ctrlFan = (e.state && e.state.fan) || "";
    ctrlMode = (e.state && e.state.mode) || "cool";
    // hàng 1: bật/tắt riêng; hàng 2: − nhiệt độ ＋
    main = `
      <div class="rrow">
        <button class="rbtn on-btn" data-cmd="on">Bật</button>
        <button class="rbtn off-btn" data-cmd="off">Tắt</button>
      </div>
      <div class="rrow">
        <button class="rbtn sm" data-cmd="temp-">−</button>
        <div class="temp-dial"><div class="dial-temp">${SNOW_SVG} <b id="ctrl-temp">${ctrlTemp}</b>°</div></div>
        <button class="rbtn sm" data-cmd="temp+">＋</button>
      </div>`;
    more = `
      <div class="ctrl-lab">Mức quạt</div>
      <div class="rrow wrap">
        ${FANS.map(([v, lab]) => `<button class="rbtn xs${v === ctrlFan ? " active" : ""}" data-fan="${v}">${lab}</button>`).join("")}
      </div>
      <div class="ctrl-lab">Chế độ</div>
      <div class="rrow wrap">
        ${MODES.map(([v, lab]) => `<button class="rbtn xs${v === "cool" ? " active" : ""}" data-mode="${v}">${lab}</button>`).join("")}
      </div>`;
  } else {
    main = `
      <div class="rrow">
        <button class="rbtn on-btn" data-cmd="on">Bật</button>
        <button class="rbtn off-btn" data-cmd="off">Tắt</button>
      </div>`;
    const extras = e.buttons
      .filter((b) => BTN_ICON[b])
      .map((b) => {
        const [ic, lab] = BTN_ICON[b];
        return `<button class="rbtn xs" data-btn="${b}">${ic ? `<span>${ic}</span>` : ""}${lab}</button>`;
      })
      .join("");
    if (extras) more = `<div class="ctrl-lab">Nút khác</div><div class="rrow wrap">${extras}</div>`;
  }
  return main + (more ? `<button class="more-toggle" id="ctrl-more-btn">⋯ Thêm</button><div id="ctrl-more" class="hidden">${more}</div>` : "");
}

function openCtrl(id) {
  const { e, r } = findEntity(id);
  if (!e) return;
  if (!unlocked()) { showRoles(); return; }
  $("ctrl-icon").innerHTML = entityIcon(e);
  $("ctrl-name").textContent = e.name;
  $("ctrl-room").textContent = r ? r.name : "";
  $("ctrl-body").innerHTML = ctrlBody(e);
  wireCtrl(e);
  $("ctrl-overlay").classList.remove("hidden");
}

function wireCtrl(e) {
  const body = $("ctrl-body");
  body.querySelectorAll("[data-cmd]").forEach((b) =>
    b.addEventListener("click", () => doCommand(e, b.dataset.cmd)));
  body.querySelectorAll("[data-btn]").forEach((b) =>
    b.addEventListener("click", () => doCommand(e, "btn:" + b.dataset.btn)));
  body.querySelectorAll("[data-fan]").forEach((b) =>
    b.addEventListener("click", () => {
      ctrlFan = b.dataset.fan;
      body.querySelectorAll("[data-fan]").forEach((x) => x.classList.toggle("active", x === b));
      sendCommand(e, "set", { mode: ctrlMode, temperature: ctrlTemp, fan: ctrlFan });
    }));
  body.querySelectorAll("[data-mode]").forEach((b) =>
    b.addEventListener("click", () => {
      ctrlMode = b.dataset.mode;
      body.querySelectorAll("[data-mode]").forEach((x) => x.classList.toggle("active", x === b));
      const params = { mode: ctrlMode, temperature: ctrlTemp };
      if (ctrlFan) params.fan = ctrlFan;
      sendCommand(e, "set", params);
    }));
  const moreBtn = body.querySelector("#ctrl-more-btn");
  if (moreBtn) moreBtn.onclick = () => {
    const box = body.querySelector("#ctrl-more");
    box.classList.toggle("hidden");
    moreBtn.textContent = box.classList.contains("hidden") ? "⋯ Thêm" : "⋯ Bớt";
  };
}

$("ctrl-close").onclick = () => $("ctrl-overlay").classList.add("hidden");

// --- camera: popup xem video (WebRTC A/V qua go2rtc; dự phòng MJPEG) + PTZ ---
let camEntity = null;
let camPc = null;  // RTCPeerConnection live A/V
let camGeneration = 0;
let camWatchTimer = null;

function stopWebrtc() {
  clearInterval(camWatchTimer);
  camWatchTimer = null;
  if (camPc) { camPc.close(); camPc = null; }
  const v = $("cam-video");
  if (v) v.srcObject = null;
}

function startWebrtc(video, entityId, allowUdp = false) {
  return new Promise((resolve, reject) => {
    const pc = new RTCPeerConnection();
    camPc = pc;
    video.muted = true;
    $("cam-mute").classList.add("hidden");
    $("cam-mute").textContent = "🔇";
    let settled = false, preferTcp = false;
    const startupTimer = setTimeout(() => done(false, "hết thời gian kết nối"), 12000);
    const onVideoData = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) done(true);
    };
    const done = (ok, why) => {
      if (settled) return;
      settled = true;
      clearTimeout(startupTimer);
      video.removeEventListener("loadeddata", onVideoData);
      video.removeEventListener("resize", onVideoData);
      if (ok) resolve();
      else {
        const error = new Error(why);
        error.tryUdp = preferTcp && !allowUdp;
        reject(error);
      }
    };
    pc.ontrack = (ev) => {
      if (video.srcObject !== ev.streams[0]) video.srcObject = ev.streams[0];
      // autoplay CÂM luôn được trình duyệt cho phép; tiếng bật qua nút 🔊
      video.play().catch(() => {});
      if (ev.track.kind === "audio") $("cam-mute").classList.remove("hidden");
    };
    // chỉ tính thành công khi có khung hình thật (loadeddata), không phải lúc có track
    video.addEventListener("loadeddata", onVideoData);
    video.addEventListener("resize", onVideoData);
    pc.onconnectionstatechange = () => {
      if (["failed", "disconnected", "closed"].includes(pc.connectionState)) {
        done(false, "kết nối sụp");
      }
    };
    (async () => {
      try {
        pc.addTransceiver("video", { direction: "recvonly" });
        pc.addTransceiver("audio", { direction: "recvonly" });
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        // chờ đủ ICE candidate trong LAN (có thời hạn để không treo)
        await new Promise((res) => {
          if (pc.iceGatheringState === "complete") return res();
          const t = setTimeout(res, 1500);
          pc.addEventListener("icegatheringstatechange", () => {
            if (pc.iceGatheringState === "complete") { clearTimeout(t); res(); }
          });
        });
        // SmartHome kiểm tra quyền camera và chuyển offer đến go2rtc cùng máy.
        const resp = await fetch(`/api/display/camera/${entityId}/webrtc`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: unlock.token, type: "offer", sdp: pc.localDescription.sdp }),
        });
        if (!resp.ok) throw new Error("webrtc " + resp.status);
        const answer = await resp.json();
        preferTcp = answer.prefer_tcp === true;
        if (preferTcp && !allowUdp) {
          const lines = answer.sdp.split(/\r?\n/);
          const hasTcp = lines.some((line) => line.startsWith("a=candidate:") && / tcp /i.test(line));
          if (hasTcp) answer.sdp = lines.filter((line) =>
            !line.startsWith("a=candidate:") || / tcp /i.test(line)).join("\r\n");
          else preferTcp = false;
        }
        await pc.setRemoteDescription(answer);
      } catch (err) { done(false, err.message); }
    })();
  });
}

function openCam(id) {
  const { e, r } = findEntity(id);
  if (!e) return;
  // popup chứa nút preset (điều khiển) nên mở cũng phải qua PIN như thiết bị khác
  if (!unlocked()) { showRoles(); return; }
  camEntity = e;
  clearTimeout(camRetryTimer);
  $("cam-icon").innerHTML = VIDEO_SVG;
  $("cam-name").textContent = e.name;
  $("cam-room").textContent = r ? r.name : "";
  renderCamPresets();
  $("cam-ctrl").classList.toggle("hidden", !e.ptz);
  $("cam-overlay").classList.remove("hidden");
  camAttempt();
}

// Một lần thử nối video (WebRTC, dự phòng MJPEG). Camera vừa cấp nguồn là
// state/RTSP còn chưa sẵn sàng — thay vì báo lỗi chết, hiện "Đang kết nối…"
// rồi tự thử lại mỗi 5s cho tới khi có hình hoặc popup đóng.
let camRetryTimer = null;

function camAttempt() {
  if (!camEntity || $("cam-overlay").classList.contains("hidden")) return;
  const generation = ++camGeneration;
  const id = camEntity.id;
  // lấy bản mới nhất từ dữ liệu refresh 30s (stream name có thể vừa được sửa)
  const found = findEntity(id);
  const cur = (found && found.e) || camEntity;
  const video = $("cam-video"), img = $("cam-img"), err = $("cam-error");
  err.textContent = "Đang kết nối với camera…";
  err.classList.remove("hidden");
  const fail = () => {
    if (generation !== camGeneration) return;
    err.textContent = "Chưa lấy được video — camera đang khởi động hoặc mất kết nối, đang thử lại…";
    err.classList.remove("hidden");
    camRetryTimer = setTimeout(camAttempt, 5000);
  };
  const fallbackMjpeg = () => {  // không WebRTC được -> MJPEG (không tiếng)
    if (generation !== camGeneration) return;
    stopWebrtc();
    video.classList.add("hidden");
    $("cam-mute").classList.add("hidden");
    img.onload = () => err.classList.add("hidden");
    img.onerror = fail;
    img.classList.remove("hidden");
    img.src = `/api/display/camera/${id}/stream?token=${encodeURIComponent(unlock.token)}&ts=${Date.now()}`;
  };
  if (cur.stream && typeof RTCPeerConnection !== "undefined") {
    img.onload = img.onerror = null;
    img.src = "";
    video.classList.remove("hidden");
    img.classList.add("hidden");
    const connect = (allowUdp = false) => startWebrtc(video, id, allowUdp).catch((error) => {
      if (generation !== camGeneration || !error.tryUdp) throw error;
      stopWebrtc();
      return connect(true);
    });
    connect().then(
      () => {
        if (generation !== camGeneration) return;
        err.classList.add("hidden");
        // Âm thanh vẫn có thể chạy khi hình bị đứng: theo dõi riêng số khung đã giải mã.
        let lastFrames = null, lastProgress = Date.now();
        camWatchTimer = setInterval(async () => {
          if (generation !== camGeneration || !camPc) return;
          if (document.hidden) { lastFrames = null; lastProgress = Date.now(); return; }
          try {
            const stats = await camPc.getStats();
            if (generation !== camGeneration) return;
            let frames = null;
            stats.forEach(s => {
              if (s.type === "inbound-rtp" && (s.kind === "video" || s.mediaType === "video")
                  && typeof s.framesDecoded === "number") frames = s.framesDecoded;
            });
            if (frames === null) return;
            if (lastFrames === null || frames !== lastFrames) lastProgress = Date.now();
            lastFrames = frames;
            if (Date.now() - lastProgress > 12000) {
              stopWebrtc();
              camAttempt();
            }
          } catch (_) { /* trình duyệt không hỗ trợ thống kê */ }
        }, 3000);
      },
      () => fallbackMjpeg());
  } else {
    fallbackMjpeg();
  }
}

function renderCamPresets() {
  const el = $("cam-presets");
  el.innerHTML = (camEntity && camEntity.presets || []).map((p, i) =>
    `<button class="cam-preset" data-goto="${i}">🎯 ${esc(p.name)}</button>`
  ).join("") || `<span class="muted small">chưa có góc nào (quản lý ở tab admin)</span>`;
  el.querySelectorAll("[data-goto]").forEach((b) =>
    b.addEventListener("click", () => sendPtz({ action: "goto", index: +b.dataset.goto })));
}

async function sendPtz(body) {
  if (!unlocked()) { showRoles(); return false; }
  if (!camEntity) return false;
  try {
    const resp = await fetch("/api/display/ptz", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: unlock.token, entity: camEntity.id, ...body }),
    });
    if (resp.status === 401) {
      unlock = { token: null, role: null };
      closeCam();  // đóng popup camera kẻo PIN hiện đè lên nền còn stream
      localStorage.removeItem("display_session"); showRoles(); refresh();
      return false;
    }
    const d = await resp.json().catch(() => ({}));
    if (!resp.ok) { alert(d.detail || "Không điều khiển được camera"); return false; }
    return true;
  } catch {
    alert("Không kết nối được");
    return false;
  }
}

function closeCam() {
  camGeneration++;
  clearTimeout(camRetryTimer);        // ngừng vòng thử lại
  stopWebrtc();                       // ngắt phiên WebRTC
  $("cam-mute").classList.add("hidden");
  $("cam-img").src = "";              // ngắt MJPEG -> server giết ffmpeg
  $("cam-overlay").classList.add("hidden");
}
$("cam-close").onclick = closeCam;
$("cam-mute").onclick = () => {  // một chạm = ngữ cảnh thao tác thật -> Chrome cho phát tiếng
  const v = $("cam-video");
  v.muted = !v.muted;
  if (!v.muted) v.play().catch(() => {});
  $("cam-mute").textContent = v.muted ? "🔇" : "🔊";
};

async function sendCommand(e, command, params) {
  if (!unlocked()) { $("ctrl-overlay").classList.add("hidden"); showRoles(); return false; }
  try {
    const resp = await fetch("/api/display/command", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: unlock.token, entity: e.id, command, params }),
    });
    if (resp.status === 401) {
      unlock = { token: null, role: null };
      $("ctrl-overlay").classList.add("hidden");
      localStorage.removeItem("display_session"); showRoles(); refresh();
      return false;
    }
    if (!resp.ok) {
      const d = await resp.json().catch(() => ({}));
      alert(d.detail || "Không điều khiển được");
      return false;
    }
    return true;
  } catch {
    alert("Không kết nối được");
    return false;
  }
}

async function doCommand(e, cmd) {
  if (cmd === "temp-" || cmd === "temp+") {
    ctrlTemp = Math.min(30, Math.max(16, ctrlTemp + (cmd === "temp+" ? 1 : -1)));
    $("ctrl-temp").textContent = ctrlTemp;
    return; // chỉnh số trước, bấm Bật mới gửi
  }
  if (cmd === "on" && e.type === "climate") {
    const params = { mode: ctrlMode, temperature: ctrlTemp };
    if (ctrlFan) params.fan = ctrlFan;
    if (await sendCommand(e, "set", params)) refresh();
    return;
  }
  if (cmd.startsWith("btn:")) {  // nút phụ IR (xoay, volume, timer...)
    if (await sendCommand(e, cmd.slice(4), {})) refresh();
    return;
  }
  if (await sendCommand(e, cmd, {})) refresh();
}

// ---------------------------------------------------------------- solar card
// 1240 -> ["1,24", "kW"]; 760 -> ["760", "W"] — đơn vị xuống hàng riêng như ô pin
function fmtWU(w) {
  if (w == null || Number.isNaN(w)) return ["–", ""];
  return w >= 1000
    ? [(w / 1000).toLocaleString("vi-VN", { maximumFractionDigits: 2 }), "kW"]
    : [`${Math.round(w)}`, "W"];
}
function renderSolar(so) {
  const card = $("solar-card");
  if (!so) {
    card.classList.add("hidden");
    return;
  }
  card.classList.remove("hidden");
  // quá 1 tiếng không có số mới -> "–", giống quy tắc cảm biến khác
  const stale = so.updated_at && Date.now() - new Date(so.updated_at) > 3600e3;
  const [loadVal, loadUnit] = stale ? ["–", ""] : fmtWU(so.load_power);
  const [pvVal, pvUnit] = stale ? ["–", ""] : fmtWU(so.pv_power);
  $("s-load").textContent = loadVal;
  $("s-load-unit").textContent = loadUnit;
  $("s-pv").textContent = pvVal;
  $("s-pv-unit").textContent = pvUnit;
  if (stale || so.battery_soc == null) {
    $("s-batt").textContent = "–";
    $("s-batt-sub").textContent = "";
    $("s-batt-fill").setAttribute("width", "0");
  } else {
    $("s-batt").textContent = `${so.battery_soc}%`;
    // thanh nạp trong icon pin đầy theo SOC (vùng vẽ trong 4.5..15.5 = 11 đơn vị)
    $("s-batt-fill").setAttribute("width", (11 * Math.min(Math.max(so.battery_soc, 0), 100) / 100).toFixed(1));
    // công suất pin theo chuẩn BMS: âm = sạc (biểu tượng sét - đang nhận năng lượng),
    // dương = xả (mũi tên lên - điện đang đi ra khỏi pin)
    const pb = so.battery_power || 0;
    const ARR_UP = '<svg class="s-arr" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>';
    const BOLT = '<svg class="s-arr s-bolt" viewBox="0 0 24 24" fill="currentColor"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/></svg>';
    const w = Math.abs(pb) >= 100 ? Math.round(Math.abs(pb) / 10) * 10 : Math.abs(pb);
    let sub;
    if (Math.abs(pb) < 30) sub = "nghỉ";
    else if (pb >= 0) sub = `${ARR_UP}<b>${w} W</b>`;   // xả
    else sub = `${BOLT}<b>${w} W</b>`;                   // sạc
    $("s-batt-sub").innerHTML = sub;
  }
}

// ---------------------------------------------------------------- timers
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
function renderTimers(timers) {
  // không có hẹn giờ thì ẩn cả card, khỏi hiện chỗ trống
  const card = $("timers-card");
  card.classList.toggle("hidden", !timers.length);
  if (!timers.length) return;
  $("timer-list").innerHTML = timers.map((t) => {
        const at = new Date(t.target_at);
        const hhmm = at.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", hour12: false });
        const day = at.toLocaleDateString("vi-VN", { day: "numeric", month: "numeric" });
        const rep = repeatLabel(t.repeat);
        return `<div class="timer">
          <div class="t-time">${rep ? "🔁 " : ""}${hhmm}<div class="t-room">${rep ? rep + " · " : ""}${day}</div></div>
          <div><div class="t-msg">${t.has_action ? "⚙️ " : ""}${esc(t.message)}</div>
          ${t.room ? `<div class="t-room">${esc(t.room)}</div>` : ""}</div>
        </div>`;
      }).join("");
}

refresh();
if (!unlocked()) showRoles();
setInterval(refresh, 30000);
