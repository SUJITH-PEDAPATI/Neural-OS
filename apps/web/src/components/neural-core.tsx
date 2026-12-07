"use client";

import dynamic from "next/dynamic";
import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTheme } from "./theme-provider";

export type CoreStatus = "idle" | "listening" | "processing" | "speaking" | "collaborating" | "success" | "error";

const NeuralScene = dynamic(() => import("./neural-scene"), { ssr: false });

class SceneBoundary extends Component<{ children: ReactNode; onError: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onError(); }
  render() { return this.state.failed ? null : this.props.children; }
}

export default function NeuralCore({ status = "idle" }: { status?: CoreStatus }) {
  const element = useRef<HTMLDivElement>(null);
  const pointer = useRef({ x: 0, y: 0, hover: false });
  const { theme } = useTheme();
  const [visible, setVisible] = useState(false);
  const [started, setStarted] = useState(false);
  const [ready, setReady] = useState(false);
  const [lost, setLost] = useState(false);
  const [motionEnabled, setMotionEnabled] = useState(false);
  const [lowPower, setLowPower] = useState(true);
  const onReady = useCallback(() => setReady(true), []);
  const onContextLost = useCallback(() => setLost(true), []);

  useEffect(() => {
    const target = element.current;
    if (!target || typeof window.WebGL2RenderingContext !== "function") return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updateMotion = () => setMotionEnabled(!reduced.matches);
    updateMotion();
    reduced.addEventListener("change", updateMotion);

    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    setLowPower(window.matchMedia("(pointer: coarse)").matches || (memory ?? 8) <= 4 || (navigator.hardwareConcurrency || 8) <= 4);

    let inView = false;
    const updateVisibility = () => {
      const nextVisible = inView && !document.hidden;
      setVisible(nextVisible);
      if (nextVisible) setStarted(true);
    };
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      updateVisibility();
    });
    observer.observe(target);
    document.addEventListener("visibilitychange", updateVisibility);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", updateVisibility);
      reduced.removeEventListener("change", updateMotion);
    };
  }, []);

  return <div ref={element} aria-hidden="true" data-neural-scene={ready && !lost ? "webgl" : "fallback"} className="relative size-full"
    onPointerMove={(event) => {
      const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
      pointer.current = { x: (event.clientX - left) / width - .5, y: (event.clientY - top) / height - .5, hover: true };
    }}
    onPointerLeave={() => { pointer.current = { x: 0, y: 0, hover: false }; }}>
    <div className={`orb-fallback pointer-events-none absolute inset-0 transition-opacity duration-200 ${ready && !lost ? "opacity-0" : ""}`}><span/><span/><span/></div>
    {started && !lost && <SceneBoundary onError={onContextLost}><NeuralScene
      theme={theme} status={status} pointer={pointer} animate={motionEnabled && visible && (!lowPower || status !== "idle")}
      visible={visible} lowPower={lowPower} onReady={onReady} onContextLost={onContextLost}
    /></SceneBoundary>}
  </div>;
}
