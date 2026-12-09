/* ReadOS-owned DIL host extensions.
 *
 * Runs after upstream `reados-dil-host.js`, and only patches the prototype it
 * exposes. Nothing upstream is rewritten, so `sync/sync-upstream.mjs` can
 * refresh /vendor/reados/ without touching this file.
 *
 * Two gaps this closes, both verified against the checked-in upstream build:
 *
 * 1. `chart` only drew bars and `pie-chart` only drew pies. `<chart type="line">`
 *    and `<chart type="area">` compiled fine and passed their props through, but
 *    every one rendered as bars. Line and area charts are the two most useful
 *    additions for trend answers, and the data shape is unchanged.
 *
 * 2. `celebration` sat in the host's UNSUPPORTED_TYPES set, so it rendered the
 *    literal text "Unsupported component: celebration" even though the model
 *    manual lists it as available. This reads the authored subtree and paints a
 *    bounded, reduced-motion-aware confirmation instead.
 *
 * Coverage limits stay honest: anything this file does not handle still falls
 * through to the upstream renderer unchanged.
 */
(function (scope) {
  "use strict";

  const HOST = scope.ReadOSDILHost;
  if (!HOST || typeof HOST.Renderer !== "function") return;
  const proto = HOST.Renderer.prototype;

  const SVG_NS = "http://www.w3.org/2000/svg";
  const number = (value, fallback) => {
    const parsed = typeof value === "number" ? value : Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  const text = (value) => (value == null ? "" : String(value));

  /** Same shape the upstream bar renderer accepts: numbers or `{label, value}`. */
  function readSeries(props) {
    const data = Array.isArray(props?.data) ? props.data.slice(0, 64) : [];
    return data.map((item, index) => ({
      label: item && typeof item === "object" ? text(item.label ?? "") : "",
      value: number(item && typeof item === "object" ? item.value : item, 0),
      index,
    }));
  }

  function plotArea(svg, points, props, scale) {
    const width = 320;
    // `height` is authored; label bandwidth follows the host font scale.
    const height = Math.max(120, number(props?.height, 180));
    const padLeft = 12;
    const padRight = 12;
    const padTop = 18 * scale;
    // Reserve room for value labels and the caption row at the bottom.
    const padBottom = (points.length && points.length <= 12 ? 30 : 18) * scale;
    const values = points.map((point) => point.value);
    let low = Math.min(...values, 0);
    let high = Math.max(...values, 0);
    if (high === low) {
      const pad = Math.max(Math.abs(high) * 0.1, 1);
      low -= pad;
      high += pad;
    }
    const x = (index) =>
      padLeft + (points.length === 1 ? (width - padLeft - padRight) / 2 : (index * (width - padLeft - padRight)) / (points.length - 1));
    const y = (value) => height - padBottom - ((value - low) / (high - low)) * (height - padBottom - padTop);
    return { width, height, x, y, low, high, baseline: y(0) };
  }

  /**
   * Draw a line (`area === false`) or filled area chart. Uses the same visual
   * vocabulary as the upstream bar chart: `currentColor` strokes, hairline
   * baseline, 9-10px labels, `<title>` per point for hover text.
   */
  function drawLineChart(dom, props, area, scale) {
    const points = readSeries(props);
    if (!points.length) {
      dom.replaceChildren();
      return;
    }
    const doc = dom.ownerDocument;
    const geometry = plotArea(null, points, props, scale);
    const { width, height, x, y, baseline } = geometry;
    // A flat series still needs a visible line, not a zero-height path.
    const flat = geometry.high === geometry.low;
    const coords = points.map((point, index) => ({ ...point, cx: x(index), cy: flat ? y(baseline / 2) : y(point.value) }));

    const svg = doc.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.setAttribute("width", "100%");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", [
      text(props?.title || "Chart"),
      ...coords.map((point) => `${point.label || point.index + 1}: ${point.value}`),
    ].join("; "));

    const add = (tag, attrs, title) => {
      const node = doc.createElementNS(SVG_NS, tag);
      for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
      if (title) {
        const tip = doc.createElementNS(SVG_NS, "title");
        tip.textContent = title;
        node.appendChild(tip);
      }
      svg.appendChild(node);
      return node;
    };

    add("line", {
      x1: 10, x2: width - 10, y1: baseline, y2: baseline,
      stroke: "currentColor", "stroke-width": 1, opacity: 0.25,
    });

    const line = coords.map((point, index) => `${index ? "L" : "M"}${point.cx.toFixed(2)} ${point.cy.toFixed(2)}`).join(" ");
    if (area) {
      const closed = `${line} L${coords[coords.length - 1].cx.toFixed(2)} ${baseline.toFixed(2)} L${coords[0].cx.toFixed(2)} ${baseline.toFixed(2)} Z`;
      add("path", { d: closed, fill: "currentColor", opacity: 0.12 });
    }
    add("path", {
      d: line, fill: "none", stroke: "currentColor", "stroke-width": 2,
      "stroke-linecap": "round", "stroke-linejoin": "round",
    });

    const showLabels = coords.length <= 12;
    for (const point of coords) {
      add("circle", {
        cx: point.cx, cy: point.cy, r: coords.length <= 24 ? 2.6 : 1.6, fill: "currentColor",
      }, `${point.label || point.index + 1}: ${point.value}`);
      if (!showLabels) continue;
      const valueLabel = add("text", {
        x: point.cx, y: point.cy - 8 * scale, "text-anchor": "middle", "font-size": 10 * scale, fill: "currentColor",
      });
      valueLabel.textContent = String(point.value);
      const caption = add("text", {
        x: point.cx, y: height - 4 * scale, "text-anchor": "middle", "font-size": 9 * scale, fill: "currentColor",
      });
      caption.textContent = point.label;
    }

    dom.replaceChildren(svg);
  }

  const upstreamRenderChart = proto.renderChart;
  if (typeof upstreamRenderChart === "function") {
    proto.renderChart = function renderChart(dom, props, type) {
      // `chartRole="market"` is upstream's own richer chart; leave it alone.
      if (type === "chart" && props?.chartRole === "market") {
        return upstreamRenderChart.call(this, dom, props, type);
      }
      const authored = text(props?.type || props?.chartType || "bar").toLowerCase();
      if (type === "chart" && (authored === "line" || authored === "area")) {
        const scale = typeof this.typographyScale === "function" ? this.typographyScale() : 1;
        // Keep the typography hook the upstream refresh path expects, so a
        // font-scale change re-enters this override rather than the bar path.
        if (dom) {
          dom.__readosDilChartTypography = { props, type, scale };
          dom.__readosDilChartType = authored;
        }
        drawLineChart(dom, props, authored === "area", Number.isFinite(scale) && scale > 0 ? scale : 1);
        return;
      }
      return upstreamRenderChart.call(this, dom, props, type);
    };
  }

  /**
   * `celebration` is decorative confirmation, not content. Render an inline
   * banner that respects reduced motion and never claims achievement the model
   * did not author text for.
   */
  function drawCelebration(dom, node, props) {
    const doc = dom.ownerDocument;
    const label = text(props?.label ?? props?.title ?? "").trim();
    const body = node?.children
      ? node.children
          .map((child) => (child.type === "#text" ? text(child.text) : ""))
          .join("")
          .trim()
      : "";
    const wrap = doc.createElement("div");
    wrap.className = "reados-dil-celebration";
    wrap.setAttribute("role", "status");
    wrap.setAttribute("data-dil-component", "celebration");

    const glyph = doc.createElement("span");
    glyph.className = "reados-dil-celebration-glyph";
    glyph.setAttribute("aria-hidden", "true");
    glyph.textContent = "✓";

    const copy = doc.createElement("div");
    copy.className = "reados-dil-celebration-copy";
    if (label) {
      const strong = doc.createElement("strong");
      strong.textContent = label;
      copy.appendChild(strong);
    }
    if (body) {
      const detail = doc.createElement("span");
      detail.textContent = body;
      copy.appendChild(detail);
    }
    if (!label && !body) {
      const fallback = doc.createElement("strong");
      fallback.textContent = text(props?.message) || "Done";
      copy.appendChild(fallback);
    }

    wrap.appendChild(glyph);
    wrap.appendChild(copy);
    dom.replaceChildren(wrap);
  }

  const upstreamDecorate = proto.decorateSpecial;
  if (typeof upstreamDecorate === "function") {
    proto.decorateSpecial = function decorateSpecial(dom, node, oldNode) {
      if (node?.type === "celebration") {
        const signature = JSON.stringify([node.props || {}, node.children || []]);
        if (dom && dom.__readosDilCelebrationSignature !== signature) {
          dom.__readosDilCelebrationSignature = signature;
          dom.__readosDilProps = node.props || {};
          if (!dom.classList.contains("reados-dil-node")) dom.classList.add("reados-dil-node");
          dom.classList.add("reados-dil-celebration-host");
          dom.removeAttribute("data-dil-unsupported");
          drawCelebration(dom, node, node.props || {});
        }
        return;
      }
      return upstreamDecorate.call(this, dom, node, oldNode);
    };
  }

  // The upstream unsupported set is frozen and already excludes celebration
  // only by rewriting memory; instead the decorateSpecial override above claims
  // the node before the generic unsupported branch can run.
  const styles = `
.reados-dil-host .reados-dil-celebration-host { display: block; margin: 4px 0; }
.reados-dil-host .reados-dil-celebration {
  display: flex; align-items: flex-start; gap: 10px;
  padding: 12px 14px; border-radius: 16px;
  border: 1px solid var(--dil-border); background: var(--dil-surface-secondary);
  color: var(--dil-text);
}
.reados-dil-host .reados-dil-celebration-glyph {
  display: inline-flex; align-items: center; justify-content: center;
  flex: none; width: 22px; height: 22px; border-radius: 999px;
  background: var(--dil-accent); color: var(--dil-accent-text);
  font-size: 13px; line-height: 1;
}
.reados-dil-host .reados-dil-celebration-copy { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.reados-dil-host .reados-dil-celebration-copy > span { color: var(--dil-muted); }
@media (prefers-reduced-motion: no-preference) {
  .reados-dil-host .reados-dil-celebration-glyph { animation: reados-dil-celebration-pop 320ms ease-out both; }
}
@keyframes reados-dil-celebration-pop {
  from { transform: scale(.6); opacity: 0; }
  to { transform: scale(1); opacity: 1; }
}
`;

  function installStyles() {
    if (typeof document === "undefined") return;
    const id = "reados-dil-extensions-style";
    if (document.getElementById(id)) return;
    const style = document.createElement("style");
    style.id = id;
    style.textContent = styles;
    (document.head || document.documentElement).appendChild(style);
  }

  if (typeof document !== "undefined" && document.readyState !== "loading") installStyles();
  else if (typeof document !== "undefined") document.addEventListener("DOMContentLoaded", installStyles, { once: true });

  // Chart type must survive the same props comparison upstream uses for
  // re-render triggers, so patched charts re-render on a `type` change.
  scope.ReadOSDILHostExtensions = Object.freeze({
    version: 1,
    charts: Object.freeze(["line", "area"]),
    celebration: true,
  });
})(typeof globalThis !== "undefined" ? globalThis : this);
