// Lightweight live tuning drawer (open with `P` key or `?tune`) and clean gallery-print
// framing hotkey (`H` key hides HUD chrome & floating map pins so any frame is wall-ready).
import { DEFAULT_PAINTERLY, PAINTERLY_PRESETS, type PainterlyPipeline, type PainterlySettings } from "../engine/painterly.ts";

type NumericKey = Exclude<keyof PainterlySettings, "enabled">;

const CONTROLS: readonly { key: NumericKey; label: string; min: number; max: number; step: number }[] = [
  { key: "paintBlend", label: "Painterly brushwork", min: 0, max: 1.0, step: 0.01 },
  { key: "brushRadius", label: "Brush size (CSS px)", min: 1.0, max: 6.5, step: 0.05 },
  { key: "sharpness", label: "Crisp detail (CAS)", min: 0, max: 1.0, step: 0.02 },
  { key: "aoStrength", label: "Contact grounding (AO)", min: 0, max: 1.0, step: 0.02 },
  { key: "inkEdges", label: "Ink crease cohesion", min: 0, max: 0.85, step: 0.02 },
  { key: "halation", label: "Sunlit halation", min: 0, max: 0.45, step: 0.01 },
  { key: "matteFinish", label: "Matte pigment curve", min: 0, max: 1.0, step: 0.02 },
  { key: "paperGrain", label: "Paper / canvas tooth", min: 0, max: 0.06, step: 0.002 },
  { key: "split", label: "Before / After wipe", min: 0, max: 1.0, step: 0.01 },
];

export function attachPainterlyStudio(
  getPipeline: () => PainterlyPipeline | undefined,
  onEnsureCinematic: () => void,
) {
  const params = new URLSearchParams(location.search);
  let panel: HTMLElement | null = null;
  let printMode = false;

  function togglePrintMode() {
    printMode = !printMode;
    const hud = document.getElementById("hud");
    const targets = document.getElementById("targets");
    if (hud) hud.style.opacity = printMode ? "0" : "";
    if (hud) hud.style.pointerEvents = printMode ? "none" : "";
    if (targets) targets.style.opacity = printMode ? "0" : "";
    if (targets) targets.style.pointerEvents = printMode ? "none" : "";
  }

  function buildPanel(): HTMLElement {
    const el = document.createElement("aside");
    el.id = "painterly-studio";
    el.style.cssText = [
      "position:fixed", "top:56px", "right:14px", "z-index:40", "width:264px",
      "padding:12px 14px", "border-radius:12px",
      "background:rgba(12,18,24,0.86)", "backdrop-filter:blur(14px)",
      "border:1px solid rgba(255,244,224,0.18)", "color:#f4efe6",
      "font:500 12px/1.35 system-ui,-apple-system,sans-serif",
      "box-shadow:0 12px 32px rgba(0,0,0,0.45)", "user-select:none",
    ].join(";");

    const header = document.createElement("div");
    header.style.cssText = "display:flex;align-items:center;justify-content:space-between;margin-bottom:8px";
    header.innerHTML = `<strong style="font-size:13px;letter-spacing:.01em">Cinematic Art Print</strong>`;
    const btnRow = document.createElement("div");
    btnRow.style.cssText = "display:flex;gap:5px";

    const mkBtn = (text: string, title: string, onClick: () => void) => {
      const b = document.createElement("button");
      b.textContent = text;
      b.title = title;
      b.style.cssText =
        "border:1px solid rgba(255,244,224,0.22);background:rgba(255,255,255,0.08);color:#f4efe6;border-radius:6px;padding:3px 7px;font:600 11px/1 system-ui;cursor:pointer";
      b.onclick = onClick;
      return b;
    };

    const inputs = new Map<NumericKey, { range: HTMLInputElement; out: HTMLElement }>();
    let toggleBtn!: HTMLButtonElement;

    const refresh = () => {
      const p = getPipeline();
      if (!p) return;
      toggleBtn.textContent = p.settings.enabled ? "On" : "Raw";
      toggleBtn.style.background = p.settings.enabled ? "rgba(218,166,94,0.36)" : "rgba(255,255,255,0.08)";
      for (const ctrl of CONTROLS) {
        const pair = inputs.get(ctrl.key);
        if (!pair) continue;
        const val = p.settings[ctrl.key];
        pair.range.value = String(val);
        pair.out.textContent = ctrl.step < 0.01 ? val.toFixed(3) : val.toFixed(2);
      }
    };

    toggleBtn = mkBtn("On", "Toggle painterly pipeline vs raw HDR", () => {
      onEnsureCinematic();
      const p = getPipeline();
      if (!p) return;
      p.settings.enabled = !p.settings.enabled;
      p.syncUniforms();
      refresh();
    });
    const resetBtn = mkBtn("Reset", "Restore Gallery Oil defaults", () => {
      const p = getPipeline();
      if (!p) return;
      Object.assign(p.settings, DEFAULT_PAINTERLY);
      p.syncUniforms();
      refresh();
    });
    const closeBtn = mkBtn("×", "Close (P)", () => {
      el.hidden = true;
    });
    btnRow.append(toggleBtn, resetBtn, closeBtn);
    header.append(btnRow);
    el.append(header);

    // One-click art style presets
    const presets = document.createElement("div");
    presets.style.cssText = "display:grid;grid-template-columns:1fr 1fr;gap:5px;margin-bottom:10px";
    for (const [label, vals] of Object.entries(PAINTERLY_PRESETS)) {
      const b = mkBtn(label, `Apply ${label} look`, () => {
        onEnsureCinematic();
        const p = getPipeline();
        if (!p) return;
        p.settings.enabled = true;
        Object.assign(p.settings, vals);
        p.syncUniforms();
        refresh();
      });
      b.style.padding = "5px 6px";
      presets.append(b);
    }
    el.append(presets);

    for (const ctrl of CONTROLS) {
      const row = document.createElement("label");
      row.style.cssText = "display:block;margin-bottom:7px";
      const top = document.createElement("div");
      top.style.cssText = "display:flex;justify-content:space-between;opacity:.9;margin-bottom:2px";
      const name = document.createElement("span");
      name.textContent = ctrl.label;
      const out = document.createElement("span");
      out.style.fontVariantNumeric = "tabular-nums";
      top.append(name, out);
      const range = document.createElement("input");
      range.type = "range";
      range.min = String(ctrl.min);
      range.max = String(ctrl.max);
      range.step = String(ctrl.step);
      range.style.cssText = "width:100%;accent-color:#e5b869;cursor:pointer;margin:0";
      range.oninput = () => {
        onEnsureCinematic();
        const p = getPipeline();
        if (!p) return;
        p.settings[ctrl.key] = Number(range.value);
        p.syncUniforms();
        out.textContent = ctrl.step < 0.01 ? p.settings[ctrl.key].toFixed(3) : p.settings[ctrl.key].toFixed(2);
      };
      row.append(top, range);
      el.append(row);
      inputs.set(ctrl.key, { range, out });
    }

    const hint = document.createElement("div");
    hint.style.cssText = "margin-top:8px;padding-top:6px;border-top:1px solid rgba(255,244,224,0.12);font-size:11px;opacity:.7";
    hint.textContent = "Keys: P studio · H clean print frame";
    el.append(hint);
    document.body.append(el);
    refresh();
    return el;
  }

  function togglePanel() {
    onEnsureCinematic();
    if (!panel) panel = buildPanel();
    else panel.hidden = !panel.hidden;
  }

  window.addEventListener("keydown", (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "h" || e.key === "H") togglePrintMode();
    else if (e.key === "p" || e.key === "P") togglePanel();
  });

  if (params.has("tune")) {
    requestAnimationFrame(() => togglePanel());
  }
}
