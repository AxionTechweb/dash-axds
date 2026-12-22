"use client";

import { useEffect, useRef } from "react";

import { landDots } from "@/lib/overview/places";

/**
 * Globo de pontos (projeção ortográfica em canvas, sem biblioteca): os
 * continentes em pontinhos e as vendas do período no local do comprador, na
 * cor primária do tema. Arraste para girar.
 */

type Point = [number, number, number];

const RAD = Math.PI / 180;
const MAX_DOTS_PER_PLACE = 400;

/** Gerador determinístico: a mesma venda cai sempre no mesmo lugar. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
}

/** Espalha as vendas de cada local num raio pequeno em volta do centro. */
function scatter(points: Point[]): Float32Array {
  const total = points.reduce((s, p) => s + Math.min(p[2], MAX_DOTS_PER_PLACE), 0);
  const out = new Float32Array(total * 2);
  let k = 0;
  points.forEach(([lat, lon, n], i) => {
    const rand = rng(Math.round((lat + 90) * 1000 + (lon + 180) * 7 + i));
    const count = Math.min(n, MAX_DOTS_PER_PLACE);
    const spread = Math.min(3.2, 0.9 + Math.sqrt(count) * 0.18);
    for (let j = 0; j < count; j++) {
      const r = spread * Math.sqrt(rand());
      const a = rand() * Math.PI * 2;
      out[k++] = lat + r * Math.sin(a);
      out[k++] = lon + (r * Math.cos(a)) / Math.max(Math.cos(lat * RAD), 0.3);
    }
  });
  return out;
}

/** Centro inicial: média das vendas (pesada), ou América do Sul. */
function initialCenter(points: Point[]): [number, number] {
  const n = points.reduce((s, p) => s + p[2], 0);
  if (!n) return [-12, -55];
  const lat = points.reduce((s, p) => s + p[0] * p[2], 0) / n;
  const lon = points.reduce((s, p) => s + p[1] * p[2], 0) / n;
  return [Math.max(-25, Math.min(25, lat)), lon];
}

export function SalesGlobe({ points }: { points: Point[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const land = landDots();
    const sales = scatter(points);
    let [lat0, lon0] = initialCenter(points);
    const primary = getComputedStyle(canvas).color;
    const fg = getComputedStyle(document.documentElement).getPropertyValue("--foreground").trim() || "0 0% 98%";

    let size = 0;
    let frame = 0;

    const draw = () => {
      frame = 0;
      const dpr = window.devicePixelRatio || 1;
      const R = (size / 2) * 0.98;
      const c = size / 2;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);

      const sinP0 = Math.sin(lat0 * RAD);
      const cosP0 = Math.cos(lat0 * RAD);
      const project = (lat: number, lon: number): [number, number, number] | null => {
        const p = lat * RAD;
        const dl = (lon - lon0) * RAD;
        const cosP = Math.cos(p);
        const cosC = sinP0 * Math.sin(p) + cosP0 * cosP * Math.cos(dl);
        if (cosC <= 0) return null;
        return [c + R * cosP * Math.sin(dl), c - R * (cosP0 * Math.sin(p) - sinP0 * cosP * Math.cos(dl)), cosC];
      };

      // Continentes: pontos que somem perto da borda.
      const dot = Math.max(0.8, size / 520);
      ctx.fillStyle = `hsl(${fg})`;
      for (let i = 0; i < land.length; i += 2) {
        const q = project(land[i], land[i + 1]);
        if (!q) continue;
        ctx.globalAlpha = 0.08 + q[2] * 0.22;
        ctx.fillRect(q[0] - dot / 2, q[1] - dot / 2, dot, dot);
      }

      // Vendas: halo largo e fraco + miolo forte, somando luz onde há muitas.
      ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = primary;
      for (const [radius, alpha] of [
        [dot * 3.2, 0.09],
        [dot * 1.3, 0.75],
      ] as const) {
        for (let i = 0; i < sales.length; i += 2) {
          const q = project(sales[i], sales[i + 1]);
          if (!q) continue;
          ctx.globalAlpha = alpha * (0.35 + q[2] * 0.65);
          ctx.beginPath();
          ctx.arc(q[0], q[1], radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
    };

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };

    const resize = new ResizeObserver(() => {
      const dpr = window.devicePixelRatio || 1;
      size = canvas.clientWidth;
      canvas.width = Math.round(size * dpr);
      canvas.height = Math.round(size * dpr);
      schedule();
    });
    resize.observe(canvas);

    let drag: { x: number; y: number } | null = null;
    const down = (e: PointerEvent) => {
      drag = { x: e.clientX, y: e.clientY };
      canvas.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!drag) return;
      const k = 180 / Math.max(size, 1);
      lon0 -= (e.clientX - drag.x) * k;
      lat0 = Math.max(-70, Math.min(70, lat0 + (e.clientY - drag.y) * k));
      drag = { x: e.clientX, y: e.clientY };
      schedule();
    };
    const up = () => {
      drag = null;
    };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);

    return () => {
      resize.disconnect();
      if (frame) cancelAnimationFrame(frame);
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
    };
  }, [points]);

  return (
    <div className="relative mx-auto aspect-square w-full max-w-[560px]">
      <div
        aria-hidden="true"
        className="absolute inset-[1%] rounded-full border border-[hsl(var(--primary)/0.45)] bg-[radial-gradient(circle_at_40%_35%,hsl(var(--foreground)/0.07),hsl(var(--background))_70%)] shadow-[0_0_70px_hsl(var(--primary)/0.28),inset_0_0_60px_hsl(var(--primary)/0.08)]"
      />
      <canvas
        ref={canvasRef}
        className="relative h-full w-full cursor-grab touch-none text-primary active:cursor-grabbing"
        role="img"
        aria-label="Globo com as vendas do período no local do comprador. Arraste para girar."
      />
    </div>
  );
}
