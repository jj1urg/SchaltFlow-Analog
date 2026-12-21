import { describe, expect, it } from 'vitest';
import { buildVoltageHeatmapLegend, mapVoltageToColor } from '../src/core/heatmap';
import { classifyWheelGesture } from '../src/core/wheelInput';

describe('SchaltFlow Analog — Auto Trackpad vs Mouse Wheel Classification', () => {
  it('keeps an entire vertical trackpad swipe (including fast >40px frames) in pan mode without zooming', () => {
    let lastTrackpadTs = -Infinity;
    const verticalSwipeDeltas = [3, 14, 42, 68, 100, 55, 22, 7];
    let t = 1000;

    for (const dy of verticalSwipeDeltas) {
      const res = classifyWheelGesture({
        mode: 'auto',
        deltaX: 0,
        deltaY: dy,
        deltaMode: 0,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        now: t,
        lastTrackpadTs,
      });
      expect(res.action, `deltaY=${dy} at t=${t} should stay pan`).toBe('pan');
      expect(res.nextLastTrackpadTs).toBe(t);
      lastTrackpadTs = res.nextLastTrackpadTs;
      t += 16;
    }
  });

  it('zooms on trackpad pinch (ctrlKey) and on discrete mouse wheel detents', () => {
    // Trackpad pinch-to-zoom even during active trackpad window
    const pinch = classifyWheelGesture({
      mode: 'auto',
      deltaX: 0,
      deltaY: -12,
      deltaMode: 0,
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      now: 1050,
      lastTrackpadTs: 1040,
    });
    expect(pinch.action).toBe('zoom');

    // Discrete line-mode mouse wheel (deltaMode=1)
    const mouseLine = classifyWheelGesture({
      mode: 'auto',
      deltaX: 0,
      deltaY: -3,
      deltaMode: 1,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      now: 3000,
      lastTrackpadTs: 1000,
    });
    expect(mouseLine.action).toBe('zoom');

    // Discrete pixel-mode mouse wheel detent (deltaY = 120 or -100, no recent trackpad)
    const mouseDetent = classifyWheelGesture({
      mode: 'auto',
      deltaX: 0,
      deltaY: 120,
      deltaMode: 0,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      now: 3000,
      lastTrackpadTs: 1000,
    });
    expect(mouseDetent.action).toBe('zoom');
  });

  it('honors explicit trackpad and mouse modes including Shift+Wheel horizontal pan', () => {
    const tpFast = classifyWheelGesture({
      mode: 'trackpad',
      deltaX: 0,
      deltaY: 120,
      deltaMode: 0,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      now: 5000,
      lastTrackpadTs: -Infinity,
    });
    expect(tpFast.action).toBe('pan');

    const mouseZoom = classifyWheelGesture({
      mode: 'mouse',
      deltaX: 0,
      deltaY: -10,
      deltaMode: 0,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      now: 5000,
      lastTrackpadTs: 4990,
    });
    expect(mouseZoom.action).toBe('zoom');

    const mouseShiftPan = classifyWheelGesture({
      mode: 'mouse',
      deltaX: 0,
      deltaY: 100,
      deltaMode: 0,
      ctrlKey: false,
      metaKey: false,
      shiftKey: true,
      now: 5000,
      lastTrackpadTs: -Infinity,
    });
    expect(mouseShiftPan.action).toBe('pan');
    expect(mouseShiftPan.panDx).toBe(-100);
    expect(mouseShiftPan.panDy).toBe(0);
  });
});

describe('SchaltFlow Analog — Voltage Heatmap Color Scale & Axis Legend', () => {
  it('maps negative, zero, and positive voltages smoothly across cool-green-warm colors', () => {
    const neg = mapVoltageToColor(-10, 10, 'dark');
    const zero = mapVoltageToColor(0, 10, 'dark');
    const pos = mapVoltageToColor(10, 10, 'dark');

    expect(neg).not.toBe(zero);
    expect(pos).not.toBe(zero);
    expect(neg).not.toBe(pos);
    expect(zero).toBe('#22c55e');
    expect(mapVoltageToColor(0, 10, 'paper')).toBe('#16a34a');
  });

  it('builds a symmetric 5-tick voltage axis legend with CSS gradient matching maxAbsVoltage', () => {
    const legend = buildVoltageHeatmapLegend(10, 'dark');
    expect(legend.scaleMax).toBe(10);
    expect(legend.gradientCss).toContain('linear-gradient(90deg,');
    expect(legend.ticks).toHaveLength(5);
    expect(legend.ticks.map((t) => t.voltage)).toEqual([-10, -5, 0, 5, 10]);
    expect(legend.ticks[0].label).toContain('-10');
    expect(legend.ticks[2].label).toBe('0 V');
    expect(legend.ticks[4].label).toContain('+10');

    // Very small voltage floor clamps cleanly to 0.5V scale
    const smallLegend = buildVoltageHeatmapLegend(0.01, 'paper');
    expect(smallLegend.scaleMax).toBe(0.5);
    expect(smallLegend.ticks[0].label).toContain('-500');
    expect(smallLegend.ticks[4].label).toContain('+500');
  });
});
