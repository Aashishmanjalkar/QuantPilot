"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { Icon } from "./Icon";

/** Set once the demo has opened by itself in this browser. */
const SEEN_KEY = "qp-demo-seen";

// The same steps as the captions in the video.
const STEPS = [
  "Pick a past day and scan for stocks breaking out.",
  "Open a stock. Its chart stops at that day.",
  "Set a stop loss and a target, then place the buy order.",
  "Step forward and see how the trade turns out.",
];

/**
 * A button that plays a short demo of the app. The demo also opens by itself on the first
 * visit. Re-record the video with `pnpm demo:record`.
 */
export function HowItWorks() {
  const [open, setOpen] = useState(false);
  const [autoPlay, setAutoPlay] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  const show = useCallback(() => {
    setAutoPlay(!window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    setOpen(true);
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  useEffect(() => {
    try {
      if (localStorage.getItem(SEEN_KEY)) return;
      localStorage.setItem(SEEN_KEY, "1");
    } catch {
      // Storage unavailable: it would open on every visit, so leave it to the button.
      return;
    }
    show();
  }, [show]);

  const close = () => dialog.current?.close();
  // The dialog has no padding, so only a click on the backdrop targets the dialog itself.
  const onBackdrop = (e: MouseEvent) => {
    if (e.target === dialog.current) close();
  };

  return (
    <>
      <button type="button" className="btn-secondary" onClick={show}>
        <Icon name="play" />
        How it works
      </button>
      <dialog
        ref={dialog}
        className="demo"
        aria-labelledby="demo-title"
        onClick={onBackdrop}
        onClose={() => setOpen(false)}
      >
        {/* Mounted only while open, so the video loads on demand and stops on close. */}
        {open && (
          <div className="demo-body">
            <div className="demo-head">
              <h2 id="demo-title">How QuantPilot works</h2>
              <button type="button" className="icon-btn" aria-label="Close" onClick={close}>
                <Icon name="close" />
              </button>
            </div>
            <video
              className="demo-video"
              src="/demo/how-it-works.webm"
              poster="/demo/how-it-works.jpg"
              width={1040}
              height={650}
              aria-label="Screen recording of the four steps below"
              controls
              muted
              playsInline
              loop
              autoPlay={autoPlay}
              preload="metadata"
            />
            <ol className="demo-steps">
              {STEPS.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <div className="demo-foot">
              <span className="muted-sm">One past example. Other trades lose money.</span>
              <Link href="/scanner" className="btn-primary" onClick={close}>
                Open the scanner
              </Link>
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}
