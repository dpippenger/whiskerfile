import { LineChart } from "echarts/charts";
import { DataZoomSliderComponent, GridComponent, TooltipComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { SVGRenderer } from "echarts/renderers";
import { useEffect, useRef } from "react";
import type { ZoomWindow } from "../../../shared/series";
import { visibleY } from "../../../shared/trend-options";

echarts.use([LineChart, GridComponent, TooltipComponent, DataZoomSliderComponent, SVGRenderer]);

/** Lets several charts show the same date at once: pointing at one shows the readings of that day in all. */
export type ChartSync = {
  /** The x of each of this chart's readings, in order. */
  xs: number[];
  /** The x pointed at in any of the charts. */
  active: number | null;
  onActive: (x: number | null) => void;
};

type ChartOption = echarts.EChartsCoreOption & { series: Parameters<typeof visibleY>[0] };

/** The part of the x axis the chart shows, or null for all of it. */
function shownWindow(chart: echarts.ECharts): ZoomWindow | null {
  const [bar] = chart.getOption()["dataZoom"] as {
    start: number;
    end: number;
    startValue: number;
    endValue: number;
  }[];
  return !bar || (bar.start <= 0 && bar.end >= 100) ? null : [bar.startValue, bar.endValue];
}

/**
 * Fits the y axis to the part in view; to everything, as the option has it,
 * when not zoomed. It reads the window from the chart, which moves one that
 * reaches past its own dates.
 */
function fitY(chart: echarts.ECharts, option: ChartOption) {
  const zoom = shownWindow(chart);
  chart.setOption({ yAxis: (zoom && visibleY(option.series, zoom)) ?? { min: null, max: null, interval: null } });
}

function applyZoom(chart: echarts.ECharts, zoom: ZoomWindow | null) {
  const to = zoom ? { startValue: zoom[0], endValue: zoom[1] } : { start: 0, end: 100 };
  // Silent: only the reader's own dragging is reported back.
  chart.dispatchAction({ type: "dataZoom", ...to }, { silent: true });
}

/**
 * Draws an ECharts option. The chart follows its container's size, is
 * replaced (not merged) when the option changes, and is disposed on unmount.
 * The part of the x axis in view is the page's to keep, so it survives a new
 * option. SVG output keeps text crisp and can be printed.
 */
export function EChart({
  option,
  className,
  label,
  zoom = null,
  onZoom,
  sync,
  highlight = null,
  onPointClick,
}: {
  option: ChartOption;
  className?: string;
  label: string;
  zoom?: ZoomWindow | null;
  onZoom?: (zoom: ZoomWindow | null) => void;
  sync?: ChartSync;
  /** The id of a series to bring forward, fading the others. */
  highlight?: string | null;
  /** Called with the index of a clicked reading. A tap on a touch screen only shows its tooltip. */
  onPointClick?: (index: number) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  const pointerInside = useRef(false);
  // The window this chart reported itself, which it already shows.
  const reported = useRef<ZoomWindow | null>(null);
  const props = { option, zoom, onZoom, sync, onPointClick };
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });

  useEffect(() => {
    const el = container.current!;
    const instance = echarts.init(el, null, { renderer: "svg" });
    chart.current = instance;
    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(el);

    instance.on("datazoom", () => {
      reported.current = shownWindow(instance);
      latest.current.onZoom?.(reported.current);
    });
    instance.on("updateAxisPointer", (event) => {
      // Tooltips shown to match another chart raise this too; only the chart pointed at leads.
      if (!pointerInside.current) return;
      const { axesInfo } = event as { axesInfo?: { value: number }[] };
      latest.current.sync?.onActive(axesInfo?.[0]?.value ?? null);
    });
    instance.on("click", (event) => {
      if (window.matchMedia("(hover: hover)").matches && event.dataIndex != null) {
        latest.current.onPointClick?.(event.dataIndex);
      }
    });
    return () => {
      observer.disconnect();
      instance.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    const instance = chart.current!;
    instance.setOption(option, { notMerge: true });
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) instance.setOption({ animation: false });
    const { zoom } = latest.current;
    if (zoom) {
      applyZoom(instance, zoom);
      fitY(instance, option);
    }
  }, [option]);

  useEffect(() => {
    if (zoom !== reported.current) applyZoom(chart.current!, zoom);
    reported.current = zoom;
    fitY(chart.current!, latest.current.option);
  }, [zoom]);

  const active = sync?.active ?? null;
  useEffect(() => {
    if (!latest.current.sync || pointerInside.current) return;
    const index = active == null ? -1 : latest.current.sync.xs.indexOf(active);
    if (index >= 0) chart.current!.dispatchAction({ type: "showTip", seriesIndex: 0, dataIndex: index });
    else {
      chart.current!.dispatchAction({ type: "hideTip" });
      // Hiding the tooltip alone can leave the crosshair behind.
      chart.current!.dispatchAction({ type: "updateAxisPointer", currTrigger: "leave" });
    }
  }, [active]);

  useEffect(() => {
    if (highlight == null) return;
    const instance = chart.current!;
    instance.dispatchAction({ type: "highlight", seriesId: highlight });
    return () => {
      if (!instance.isDisposed()) instance.dispatchAction({ type: "downplay", seriesId: highlight });
    };
  }, [highlight, option]);

  return (
    <div
      ref={container}
      role="img"
      aria-label={label}
      className={className}
      onPointerEnter={() => {
        pointerInside.current = true;
      }}
      onPointerLeave={(e) => {
        pointerInside.current = false;
        // After a tap the tooltips stay up to be read.
        if (e.pointerType === "mouse") sync?.onActive(null);
      }}
    />
  );
}
