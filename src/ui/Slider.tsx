import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { ComponentChild } from "preact";
import { syscall } from "@silverbulletmd/silverbullet/syscall";
import type { SlideDescriptor, SliderOptions } from "./index";
import cx from "./classnames";
import { useFullscreen } from "./useFullscreen";
import {
  IconChevronLeft,
  IconChevronRight,
  IconChevronUp,
  IconChevronDown,
  IconMaximize,
  IconMinimize,
  IconCopy,
  IconZoomIn,
  IconZoomOut,
  IconReset,
} from "./icons";

const TRANSITIONS = [
  "fade", "slide", "zoom", "slide-up", "slide-down",
  "flip", "flip-vertical", "rotate", "blur", "squeeze",
];

const ALL_TRANSITION_CLASSES = TRANSITIONS.flatMap((n) => [
  `transition-${n}-in`,
  `transition-${n}-out`,
]).concat([
  "transition-slide-next-in", "transition-slide-next-out",
  "transition-slide-prev-in", "transition-slide-prev-out",
]);

const KIND_LABELS: Record<string, string> = {
  image: "IMG", video: "VID", audio: "AUD",
  youtube: "YT", unknown: "FILE",
};

interface Props {
  slides: SlideDescriptor[];
  options: SliderOptions;
  root: HTMLElement;
}

interface YouTubePlayer {
  destroy(): void;
  getCurrentTime(): number;
  getDuration(): number;
  seekTo(seconds: number, allowSeekAhead?: boolean): void;
}

interface YouTubeIframeApi {
  Player: new (
    iframe: HTMLIFrameElement,
    options: {
      events: {
        onReady: (event: { target: YouTubePlayer }) => void;
        onStateChange?: () => void;
        onError?: (event: { data: number }) => void;
      };
    },
  ) => YouTubePlayer;
}

interface YouTubeWindow extends Window {
  YT?: YouTubeIframeApi;
  onYouTubeIframeAPIReady?: () => void;
}

let youTubeApiPromise: Promise<YouTubeIframeApi> | null = null;

function loadYouTubeIframeApi(): Promise<YouTubeIframeApi> {
  const youTubeWindow = window as YouTubeWindow;
  if (youTubeWindow.YT?.Player) {
    return Promise.resolve(youTubeWindow.YT);
  }
  if (youTubeApiPromise) return youTubeApiPromise;

  youTubeApiPromise = new Promise((resolve, reject) => {
    const previousCallback = youTubeWindow.onYouTubeIframeAPIReady;
    youTubeWindow.onYouTubeIframeAPIReady = () => {
      previousCallback?.();
      if (youTubeWindow.YT?.Player) {
        resolve(youTubeWindow.YT);
      } else {
        reject(new Error("YouTube IFrame API loaded without a player constructor"));
      }
    };

    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.onerror = () => {
      youTubeApiPromise = null;
      reject(new Error("Failed to load YouTube IFrame API"));
    };
    document.head.appendChild(script);
  });
  return youTubeApiPromise;
}

function storePlaybackPosition(slide: SlideDescriptor, seconds: number): Promise<void> {
  return syscall("clientStore.set", "silverbullet-media-extended.latestPlayback", {
    seconds,
    src: slide.src,
    rawPath: slide.rawPath,
    remote: slide.remote,
    kind: slide.kind,
  });
}

function youtubeTimestampUrl(src: string, seconds: number): string | null {
  const videoId = youtubeVideoId(src);
  return videoId
    ? `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&t=${seconds}s`
    : null;
}

function youtubeVideoId(src: string): string | null {
  try {
    const url = new URL(src);
    if (url.hostname.toLowerCase() === "youtu.be") {
      return url.pathname.split("/").filter(Boolean)[0] ?? null;
    }
    return url.searchParams.get("v") ??
      url.pathname.match(/^\/(?:embed|shorts)\/([^/]+)/)?.[1] ??
      null;
  } catch {
    return null;
  }
}

function timestampSeconds(url: URL): number | null {
  const raw = url.searchParams.get("t") ??
    new URLSearchParams(url.hash.slice(1)).get("t");
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const match = raw.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i);
  if (!match || !match[0]) return null;
  return Number(match[1] ?? 0) * 3600 +
    Number(match[2] ?? 0) * 60 +
    Number(match[3] ?? 0);
}

export function Slider({ slides, options, root }: Props) {
  const effect = TRANSITIONS.includes(options.transitionEffect)
    ? options.transitionEffect
    : "fade";
  const dur = Math.max(0, Number(options.transitionDuration) || 300);
  const verticalThumbs =
    options.thumbnailPosition === "left" || options.thumbnailPosition === "right";

  const [idx, setIdx] = useState(0);
  const directionRef = useRef<"next" | "prev">("next");
  const [thumbsCollapsed, setThumbsCollapsed] = useState(
    options.thumbnailsCollapsedByDefault,
  );
  const [displayedIdx, setDisplayedIdx] = useState(0);
  const [playbackTime, setPlaybackTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [transcriptText, setTranscriptText] = useState("");
  const [pinned, setPinned] = useState(false);
  const isFirstRender = useRef(true);
  const isFirstDisplay = useRef(true);

  const mediaWrapRef = useRef<HTMLDivElement>(null);
  const youTubePlayerRef = useRef<YouTubePlayer | null>(null);
  const thumbContainerRef = useRef<HTMLDivElement>(null);
  const thumbElsRef = useRef<HTMLElement[]>([]);
  const mediaImgRef = useRef<HTMLImageElement>(null);
  const sliderContainerRef = useRef<HTMLDivElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const activeMedia = useCallback(
    () => mediaWrapRef.current?.querySelector<HTMLMediaElement>("video, audio") ?? null,
    [],
  );
  const { isFullscreen, toggle: toggleFullscreen } = useFullscreen(root);
  const zoom = useZoomPan(mediaImgRef, displayedIdx);

  const wrapperStyle = {
    "--slider-width": options.width,
    "--slider-height": options.height,
    "--transition-duration": dur + "ms",
  } as preact.JSX.CSSProperties;
  const wrapperClass = cx("silverbullet-media-extended-wrapper", verticalThumbs ? "flex-row" : "flex-column");

  const requestHeight = useCallback(() => {
    if (!globalThis.parent) return;
    const el = wrapperRef.current;
    if (!el) return;
    const h = Math.max(
      el.scrollHeight,
      el.offsetHeight,
      document.body.scrollHeight,
      document.body.offsetHeight,
    ) + 18;
    globalThis.parent.postMessage({ type: "setHeight", height: h }, "*");
  }, []);

  const goPrev = useCallback(() => {
    directionRef.current = "prev";
    setIdx((i) => (i - 1 + slides.length) % slides.length);
  }, [slides.length]);

  const goNext = useCallback(() => {
    directionRef.current = "next";
    setIdx((i) => (i + 1) % slides.length);
  }, [slides.length]);

  const touchXRef = useRef(0);
  const onKeyDown = useCallback((e: KeyboardEvent) => {
    if (e.key === "ArrowLeft") { goPrev(); e.preventDefault(); }
    else if (e.key === "ArrowRight") { goNext(); e.preventDefault(); }
  }, [goPrev, goNext]);
  const onTouchStart = useCallback((e: TouchEvent) => {
    touchXRef.current = e.touches[0].clientX;
  }, []);
  const onTouchEnd = useCallback((e: TouchEvent) => {
    const dx = touchXRef.current - e.changedTouches[0].clientX;
    if (Math.abs(dx) > 50) { if (dx > 0) goNext(); else goPrev(); }
  }, [goPrev, goNext]);

  // Apply transition classes to the media wrapper. Uses directionRef so the
  // callback identity is stable and doesn't re-trigger effects.
  const applyTransition = useCallback(
    (isIn: boolean) => {
      const mw = mediaWrapRef.current;
      if (!mw) return;
      mw.classList.remove(...ALL_TRANSITION_CLASSES);
      let cls: string;
      if (effect === "slide") {
        const d = directionRef.current === "next" ? "next" : "prev";
        cls = `transition-slide-${d}-${isIn ? "in" : "out"}`;
      } else {
        cls = `transition-${effect}-${isIn ? "in" : "out"}`;
      }
      mw.classList.add(cls || "transition-fade-in");
    },
    [effect],
  );

  // Force-load the active thumbnail image.
  useEffect(() => {
    if (!options.carouselShowThumbnails) return;
    const active = thumbElsRef.current[idx];
    if (active && active.tagName === "IMG") {
      const ds = active.getAttribute("data-src");
      if (ds) {
        active.setAttribute("src", ds);
        active.removeAttribute("data-src");
      }
    }
    // Scroll active thumbnail into view.
    const container = thumbContainerRef.current;
    if (active && container) {
      if (verticalThumbs) {
        container.scrollTo({
          top: active.offsetTop - container.clientHeight / 2 + active.clientHeight / 2,
          behavior: "smooth",
        });
      } else {
        container.scrollTo({
          left: active.offsetLeft - container.clientWidth / 2 + active.clientWidth / 2,
          behavior: "smooth",
        });
      }
    }
  }, [idx, options.carouselShowThumbnails, verticalThumbs]);

  // Transition: mirror the old runtime's synchronous sequence exactly.
  // On idx change: (1) apply out-class to media wrapper, (2) after dur ms
  // swap displayedIdx (Preact re-renders new content), (3) on the next paint
  // force reflow + apply in-class. All class manipulation is direct DOM, not
  // state-driven, so the browser paints the intermediate opacity:0 frame.
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    // Step 1: out-transition on current (old) content.
    applyTransition(false);
    const t = setTimeout(() => {
      // Step 2: swap content. Preact will re-render with new displayedIdx.
      setDisplayedIdx(idx);
    }, dur);
    return () => clearTimeout(t);
  }, [idx, applyTransition, dur]);

  // Step 3: after the content swap commits, force reflow + apply in-class.
  // Runs after paint; force a reflow so the browser registers the
  // out-class's opacity:0 state, then apply the in-class.
  useEffect(() => {
    if (isFirstDisplay.current) {
      isFirstDisplay.current = false;
      return;
    }
    if (displayedIdx !== idx) return;
    const mw = mediaWrapRef.current;
    if (!mw) return;
    // The out-class is still on the wrapper (opacity:0). Force a reflow so
    // the browser registers the current state, then apply the in-class.
    void mw.offsetWidth;
    applyTransition(true);
    requestHeight();
  }, [displayedIdx, idx, applyTransition, requestHeight]);

  // Lazy-load thumbnails via IntersectionObserver.
  useEffect(() => {
    if (!options.carouselShowThumbnails || !("IntersectionObserver" in window)) return;
    const container = thumbContainerRef.current;
    if (!container) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            const img = e.target as HTMLImageElement;
            const ds = img.getAttribute("data-src");
            if (ds && !img.src) {
              img.src = ds;
              img.removeAttribute("data-src");
            }
            observer.unobserve(img);
          }
        }
      },
      { root: container, rootMargin: "200px" },
    );
    for (const t of thumbElsRef.current) {
      if (t.tagName === "IMG" && t.getAttribute("data-src")) observer.observe(t);
    }
    return () => observer.disconnect();
  }, [options.carouselShowThumbnails]);

  // Keyboard, wheel, and touch navigation are wired via Preact events on the
  // .slider-content element (see JSX below) — no manual addEventListener.

  // Autoplay / slideshow.
  useEffect(() => {
    if (options.slideshowSpeed <= 0) return;
    const id = setInterval(goNext, options.slideshowSpeed * 1000);
    const onVis = () => { if (document.hidden) clearInterval(id); };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", onVis); };
  }, [options.slideshowSpeed, goNext]);

  // Height polling on thumbnail toggle — needed in BOTH directions so the
  // iframe grows on expand and shrinks on collapse.
useEffect(() => {
  setPlaybackTime(0);
  setDuration(0);

  const media = activeMedia();
  if (!media) return;

  const slide = slides[displayedIdx];
  let lastSent = 0;

  const update = () => {
    const seconds = media.currentTime || 0;

    setPlaybackTime(seconds);
    setDuration(
      Number.isFinite(media.duration) ? media.duration : 0,
    );

    // Avoid excessive calls to the parent plug.
    const now = Date.now();

    if (now - lastSent >= 500) {
      lastSent = now;

      void storePlaybackPosition(slide, seconds).catch((err: unknown) => {
        console.error("[media-extended] Failed to store playback position:", err);
      });
    }
  };

  media.addEventListener("timeupdate", update);
  media.addEventListener("loadedmetadata", update);
  media.addEventListener("seeked", update);

  update();

  return () => {
    media.removeEventListener("timeupdate", update);
    media.removeEventListener("loadedmetadata", update);
    media.removeEventListener("seeked", update);
  };
}, [activeMedia, displayedIdx]);

  useEffect(() => {
    setPlaybackTime(0);
    setDuration(0);
    youTubePlayerRef.current = null;

    const slide = slides[displayedIdx];
    if (slide.kind !== "youtube") return;

    const iframe = mediaWrapRef.current?.querySelector<HTMLIFrameElement>("iframe");
    if (!iframe) return;

    let disposed = false;
    let player: YouTubePlayer | null = null;
    let lastSent = 0;
    const update = () => {
      if (!player) return;
      const seconds = player.getCurrentTime() || 0;
      setPlaybackTime(seconds);
      setDuration(player.getDuration() || 0);

      const now = Date.now();
      if (now - lastSent >= 500) {
        lastSent = now;
        void storePlaybackPosition(slide, seconds).catch((err: unknown) => {
          console.error("[media-extended] Failed to store YouTube playback position:", err);
        });
      }
    };

    void loadYouTubeIframeApi()
      .then((api) => {
        if (disposed) return;
        player = new api.Player(iframe, {
          events: {
            onReady: (event) => {
              if (disposed) {
                event.target.destroy();
                return;
              }
              player = event.target;
              youTubePlayerRef.current = player;
              update();
            },
            onStateChange: update,
            onError: (event) => {
              console.error("[media-extended] YouTube player error:", event.data);
            },
          },
        });
      })
      .catch((err: unknown) => {
        if (!disposed) {
          console.error("[media-extended] Failed to initialize YouTube player:", err);
        }
      });

    const intervalId = window.setInterval(update, 500);
    return () => {
      disposed = true;
      window.clearInterval(intervalId);
      if (youTubePlayerRef.current === player) {
        youTubePlayerRef.current = null;
      }
      player?.destroy();
    };
  }, [displayedIdx, slides]);

  useEffect(() => {
    let pageDocument: Document;
    try {
      pageDocument = window.parent.document;
    } catch (err) {
      console.error("[media-extended] Could not access the host page for timestamp links:", err);
      return;
    }

    const slide = slides[displayedIdx];
    const handleClick = (event: MouseEvent) => {
      let node = event.target as Node | null;
      let anchor: HTMLAnchorElement | null = null;
      while (node && node !== pageDocument) {
        if (node.nodeType === Node.ELEMENT_NODE && (node as Element).tagName === "A") {
          anchor = node as HTMLAnchorElement;
          break;
        }
        node = node.parentNode;
      }
      if (!anchor) return;

      let linkUrl: URL;
      try {
        linkUrl = new URL(anchor.href, pageDocument.baseURI);
      } catch {
        return;
      }
      const seconds = timestampSeconds(linkUrl);
      if (seconds === null) return;

      if (
        slide.kind === "youtube" &&
        youtubeVideoId(linkUrl.href) === youtubeVideoId(slide.src) &&
        youTubePlayerRef.current
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        youTubePlayerRef.current.seekTo(seconds, true);
        setPlaybackTime(seconds);
        return;
      }

      const media = activeMedia();
      if (!media) return;
      const mediaUrl = new URL(media.currentSrc || media.src, pageDocument.baseURI);
      mediaUrl.hash = "";
      linkUrl.hash = "";
      if (mediaUrl.href !== linkUrl.href) return;

      event.preventDefault();
      event.stopImmediatePropagation();
      media.currentTime = Math.max(
        0,
        Math.min(seconds, Number.isFinite(media.duration) ? media.duration : seconds),
      );
      setPlaybackTime(media.currentTime);
    };

    // Handle matching links before SilverBullet's normal link navigation.
    pageDocument.addEventListener("click", handleClick, true);
    return () => pageDocument.removeEventListener("click", handleClick, true);
  }, [activeMedia, displayedIdx, slides]);

  const formatTime = (seconds: number) => {
    const n = Math.max(0, Math.floor(seconds));
    const h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), sec = n % 60;
    return h ? [h,m,sec].map(v => String(v).padStart(2,"0")).join(":") : [m,sec].map(v => String(v).padStart(2,"0")).join(":");
  };

  const insertTimestamp = useCallback(async () => {
    const slide = slides[displayedIdx];
    const media = activeMedia();
    const youtubePlayer = youTubePlayerRef.current;
    if (slide.kind === "youtube" && !youtubePlayer) {
      await syscall("editor.flashNotification", "YouTube player is still loading.", "warning");
      return;
    }
    if (slide.kind !== "youtube" && !media) {
      await syscall("editor.flashNotification", "Timestamp capture supports HTML5 video/audio and YouTube.", "warning");
      return;
    }

    const seconds = Math.floor(
      slide.kind === "youtube"
        ? youtubePlayer?.getCurrentTime() || 0
        : media?.currentTime || 0,
    );
    const stamp = formatTime(seconds);
    const source = slide.src.split("#")[0];
    const link =
      slide.kind === "youtube"
        ? youtubeTimestampUrl(source, seconds)
        : `${source}#t=${seconds}`;
    if (!link) {
      await syscall("editor.flashNotification", "Could not determine the YouTube video URL.", "warning");
      return;
    }
    await syscall("editor.insertAtCursor", `[${stamp}](${link})`);
    await syscall("editor.flashNotification", `Inserted ${stamp}`, "info");
  }, [activeMedia, slides, displayedIdx]);

  const captureFrame = useCallback(() => {
    const media = activeMedia() as HTMLVideoElement | null;
    if (!media || media.tagName !== "VIDEO") { void syscall("editor.flashNotification", "Screenshot capture requires an HTML5 video.", "warning"); return; }
    try {
      const canvas = document.createElement("canvas");
      canvas.width = media.videoWidth; canvas.height = media.videoHeight;
      canvas.getContext("2d")?.drawImage(media, 0, 0);
      const a = document.createElement("a");
      a.href = canvas.toDataURL("image/png");
      a.download = `media-${formatTime(media.currentTime).replaceAll(":","-")}.png`;
      a.click();
    } catch { void syscall("editor.flashNotification", "Screenshot blocked by cross-origin media security.", "warning"); }
  }, [activeMedia, displayedIdx]);

  const seekTo = (seconds: number) => {
    const media = activeMedia();
    if (media) {
      media.currentTime = Math.max(0, Math.min(seconds, Number.isFinite(media.duration) ? media.duration : seconds));
      setPlaybackTime(media.currentTime);
    } else {
      youTubePlayerRef.current?.seekTo(seconds, true);
    }
  };

  const parseTranscript = (text: string) => {
    const cues: {time:number; label:string}[] = [];
    const blocks = text.replace(/\r/g, "").split(/\n\s*\n/);
    for (const block of blocks) {
      const match = block.match(/(?:(\d{1,2}:)?\d{2}:\d{2}[,.]\d{3})\s+-->\s+(?:\d{1,2}:)?\d{2}:\d{2}[,.]\d{3}\s*\n([\s\S]*)/);
      if (!match) continue;
      const t = match[0].split(/\s+-->/)[0].trim().replace(",", ".").split(":");
      const time = t.reduce((a,v)=>a*60+Number(v),0);
      const label = match[1].replace(/<[^>]+>/g, " ").replace(/\s+/g," ").trim();
      if (label) cues.push({time, label});
    }
    return cues;
  };

  const onPlayerKey = useCallback((e: KeyboardEvent) => {
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "t") { e.preventDefault(); void insertTimestamp(); }
    if (e.key === " ") { const m=activeMedia(); if (m && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement)) { e.preventDefault(); m.paused ? void m.play() : m.pause(); } }
  }, [insertTimestamp]);

  useEffect(() => { window.addEventListener("keydown", onPlayerKey); return () => window.removeEventListener("keydown", onPlayerKey); }, [onPlayerKey]);

  const copyLink = useCallback(async () => {
    const s = slides[displayedIdx];
    const link = s.remote ? s.src : `![[${s.rawPath || ""}]]`;
    try { await syscall("editor.copyToClipboard", link); } catch { /* ignore */ }
  }, [slides, displayedIdx]);

  const toggleThumbs = useCallback(() => {
    setThumbsCollapsed((c) => !c);
  }, []);

  // Height polling on mount.
  useEffect(() => {
    requestHeight();
    let checks = 0;
    const id = setInterval(() => {
      requestHeight();
      if (++checks > 25) clearInterval(id);
    }, 100);
    return () => clearInterval(id);
  }, [requestHeight]);

  const s = slides[displayedIdx];

  const setThumbRef = (i: number) => (el: Element | null) => {
    if (el) thumbElsRef.current[i] = el as any;
  };

  const sectionClass = cx(
    "ms-thumbnail-section",
    verticalThumbs ? "ms-vertical" : "ms-horizontal",
    { "ms-collapsed": thumbsCollapsed },
  );
  const thumbSection = options.carouselShowThumbnails && (
    <div class={sectionClass}>
      {options.showThumbnailToggle && (
        <button
          class={cx("ms-thumbnail-toggle-btn", { "ms-vertical": verticalThumbs })}
          title="Toggle thumbnails"
          onClick={toggleThumbs}
        >
          {verticalThumbs
            ? (thumbsCollapsed ? <IconChevronRight /> : <IconChevronLeft />)
            : (thumbsCollapsed ? <IconChevronUp /> : <IconChevronDown />)}
        </button>
      )}
      <div
        ref={thumbContainerRef as any}
        class={cx("thumbnail-container", verticalThumbs ? "vertical" : "horizontal", { "ms-collapsed": thumbsCollapsed })}
      >
        {slides.map((slide, i) => {
          const isImg = slide.kind === "image" || slide.kind === "youtube";
          return isImg ? (
            <img
              class={cx("thumbnail", { "vertical-thumb": verticalThumbs })}
              data-src={slide.thumb || slide.src}
              loading="lazy"
              ref={setThumbRef(i)}
              onClick={() => setIdx(i)}
            />
          ) : (
            <div
              class={cx("thumbnail-placeholder", { "vertical-thumb": verticalThumbs })}
              ref={setThumbRef(i)}
              onClick={() => setIdx(i)}
            >
              {KIND_LABELS[slide.kind] ?? "FILE"}
            </div>
          );
        })}
      </div>
    </div>
  );

  const mediaContent = renderMedia(s, options, mediaImgRef, zoom.handlers);
  const isZoomable = s.kind === "image";

  const onZoomInBtn = useCallback(() => {
    const r = sliderContainerRef.current?.getBoundingClientRect();
    if (r) zoom.zoomAt(0.5, r.left + r.width / 2, r.top + r.height / 2);
  }, [zoom]);
  const onZoomOutBtn = useCallback(() => {
    const r = sliderContainerRef.current?.getBoundingClientRect();
    if (r) zoom.zoomAt(-0.5, r.left + r.width / 2, r.top + r.height / 2);
  }, [zoom]);

  const thumbsFirst = options.thumbnailPosition === "top" || options.thumbnailPosition === "left";

  return (
    <div ref={wrapperRef} class={cx(wrapperClass, { "ms-pinned": pinned })} style={wrapperStyle}>
      {thumbsFirst && thumbSection}
      <div
        class="slider-content"
        tabIndex={0}
        onKeyDown={onKeyDown}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        <div
          ref={sliderContainerRef}
          class={cx("slider-container", { "fullscreen-slider": isFullscreen })}
          onWheel={isZoomable ? zoom.handlers.onWheel : undefined}
        >
          <div ref={mediaWrapRef} class="media-wrapper">
            <div key={displayedIdx} class="media-inner">
              {mediaContent}
            </div>
          </div>
          {(s.kind === "video" || s.kind === "audio" || s.kind === "youtube") && (
            <div class="ms-timebar">
              <span>{formatTime(playbackTime)} / {formatTime(duration)}</span>
              <button title="Insert timestamp (Ctrl+Shift+T)" onClick={() => void insertTimestamp()}>＋ Timestamp</button>
              {s.kind === "video" && <button title="Capture video frame" onClick={captureFrame}>Screenshot</button>}
              <button title="Load/paste SRT or VTT transcript" onClick={() => setTranscriptOpen(v => !v)}>Transcript</button>
              <button title="Pin player in this slider" onClick={() => setPinned(v => !v)}>{pinned ? "Unpin" : "Pin"}</button>
            </div>
          )}
          {transcriptOpen && (
            <div class="ms-transcript-panel">
              <textarea value={transcriptText} onInput={(e) => setTranscriptText((e.target as HTMLTextAreaElement).value)} placeholder="Paste SRT or WebVTT transcript here…" />
              <div class="ms-transcript-cues">
                {parseTranscript(transcriptText).map((cue, i) => <button key={i} onClick={() => seekTo(cue.time)}>{formatTime(cue.time)} — {cue.label}</button>)}
              </div>
            </div>
          )}
          {options.enhancedView && isZoomable && (
            <ZoomControls
              state={zoom.state}
              onZoomIn={onZoomInBtn}
              onZoomOut={onZoomOutBtn}
              onReset={zoom.reset}
            />
          )}
          {zoom.dragging && (
            <div
              class="zoom-drag-overlay"
              onMouseMove={zoom.onDragMove}
              onMouseUp={zoom.onDragEnd}
            />
          )}
        </div>
        <div class="slider-caption-container">
          {s.caption && options.captionMode === "below" && (
            <div class="slider-caption">{s.caption}</div>
          )}
        </div>
        {slides.length > 1 && (
          <>
            <button
              class="slider-btn prev"
              title="Previous"
              onClick={goPrev}
            >
              <IconChevronLeft />
            </button>
            <button
              class="slider-btn next"
              title="Next"
              onClick={goNext}
            >
              <IconChevronRight />
            </button>
          </>
        )}
      </div>
      {!thumbsFirst && thumbSection}
      {options.enhancedView && (
        <>
          <button
            class="fullscreen-btn"
            title="Fullscreen"
            onClick={toggleFullscreen}
          >
            {isFullscreen ? <IconMinimize /> : <IconMaximize />}
          </button>
          <button
            class="copy-btn"
            title="Copy markdown link"
            onClick={copyLink}
          >
            <IconCopy />
          </button>
        </>
      )}
    </div>
  );
}

function renderMedia(
  s: SlideDescriptor,
  opts: SliderOptions,
  imgRef: preact.RefObject<HTMLImageElement>,
  handlers?: ZoomHandlers,
): ComponentChild {
  if (!s) return null;
  switch (s.kind) {
    case "image":
      return (
        <img
          class="slider-media can-zoom"
          src={s.src}
          loading="lazy"
          ref={imgRef as any}
          onClick={handlers?.onClick}
          onMouseDown={handlers?.onMouseDown}
        />
      );
    case "video":
      return (
        <video class="slider-media" src={s.src} controls autoplay={opts.autoplay} />
      );
    case "audio":
      return <audio class="slider-media audio-media" src={s.src} controls />;
    case "youtube":
      return (
        <iframe
          class="slider-media"
          src={s.embed || ""}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
        />
      );
    default:
      return <a class="slider-media" href={s.src} target="_blank">Open file</a>;
  }
}

interface ZoomState {
  scale: number;
  tx: number;
  ty: number;
}

const ZOOM_MIN = 1;
const ZOOM_MAX = 5;

type ZoomHandlers = {
  onClick: (e: MouseEvent) => void;
  onMouseDown: (e: MouseEvent) => void;
  onWheel: (e: WheelEvent) => void;
};

// Zoom & pan state + handlers for an image. Returns Preact event handlers to
// attach to the <img> (onClick toggles zoom-to-point, onMouseDown starts a
// drag, onWheel zooms with ctrl/cmd). Document mousemove/mouseup are tracked
// only while dragging. transform-origin is center.
function useZoomPan(targetRef: preact.RefObject<HTMLImageElement>, slideKey: number) {
  const [state, setState] = useState<ZoomState>({ scale: 1, tx: 0, ty: 0 });
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef({ startX: 0, startY: 0 });

  const applyTransform = useCallback((s: ZoomState) => {
    const img = targetRef.current;
    if (!img) return;
    img.style.transform = `translate(${s.tx}px, ${s.ty}px) scale(${s.scale})`;
    img.classList.add("img-transformed");
    img.classList.toggle("zoomed", s.scale > 1);
  }, [targetRef]);

  // Reset whenever the displayed slide changes.
  useEffect(() => {
    setState({ scale: 1, tx: 0, ty: 0 });
  }, [slideKey]);

  useEffect(() => {
    applyTransform(state);
  }, [state, applyTransform]);

  const zoomAt = useCallback((delta: number, cx: number, cy: number) => {
    const img = targetRef.current;
    if (!img) return;
    const rect = img.getBoundingClientRect();
    const imgCenterX = rect.left + rect.width / 2;
    const imgCenterY = rect.top + rect.height / 2;
    const offsetX = cx - imgCenterX;
    const offsetY = cy - imgCenterY;
    setState((prev) => {
      const oldScale = prev.scale;
      const scale = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, prev.scale + delta));
      if (scale === oldScale) return prev;
      let tx = prev.tx;
      let ty = prev.ty;
      if (delta > 0) {
        tx -= offsetX * (scale / oldScale - 1);
        ty -= offsetY * (scale / oldScale - 1);
      } else {
        tx = prev.tx * (scale / oldScale);
        ty = prev.ty * (scale / oldScale);
      }
      return { scale, tx, ty };
    });
  }, [targetRef]);

  const onClick = useCallback((e: MouseEvent) => {
    if (dragging) return; // ignore clicks ending a drag
    e.preventDefault();
    e.stopPropagation();
    const img = targetRef.current;
    if (!img) return;
    setState((prev) => {
      if (prev.scale > 1) return { scale: 1, tx: 0, ty: 0 };
      const rect = img.getBoundingClientRect();
      const cx = (e.clientX - rect.left) / rect.width;
      const cy = (e.clientY - rect.top) / rect.height;
      const scale = 1.25;
      return {
        scale,
        tx: -(cx - 0.5) * rect.width * (scale - 1),
        ty: -(cy - 0.5) * rect.height * (scale - 1),
      };
    });
  }, [targetRef, dragging]);

  const onMouseDown = useCallback((e: MouseEvent) => {
    setState((prev) => {
      if (prev.scale <= 1) return prev;
      dragStartRef.current = { startX: e.clientX - prev.tx, startY: e.clientY - prev.ty };
      setDragging(true);
      e.preventDefault();
      e.stopPropagation();
      return prev;
    });
  }, []);

  const onDragMove = useCallback((e: MouseEvent) => {
    e.preventDefault();
    setState((prev) => ({
      ...prev,
      tx: e.clientX - dragStartRef.current.startX,
      ty: e.clientY - dragStartRef.current.startY,
    }));
  }, []);

  const onDragEnd = useCallback((e: MouseEvent) => {
    e.preventDefault();
    setDragging(false);
  }, []);

  const onWheel = useCallback((e: WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();
    const delta = e.deltaY < 0 ? 0.2 : -0.2;
    zoomAt(delta, e.clientX, e.clientY);
  }, [zoomAt]);

  const reset = useCallback(() => setState({ scale: 1, tx: 0, ty: 0 }), []);

  return {
    state,
    handlers: { onClick, onMouseDown, onWheel } as ZoomHandlers,
    reset,
    zoomAt,
    dragging,
    onDragMove,
    onDragEnd,
  };
}

// Zoom +/-/reset button cluster.
function ZoomControls({ state, onZoomIn, onZoomOut, onReset }: {
  state: ZoomState;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset: () => void;
}) {
  const disabled = state.scale <= ZOOM_MIN && state.tx === 0 && state.ty === 0;
  return (
    <div class="zoom-controls" style={{ opacity: state.scale > 1 ? 1 : 0.5 }}>
      <button class="zoom-btn" title="Zoom in" onClick={onZoomIn}><IconZoomIn /></button>
      <button class="zoom-btn" title="Zoom out" onClick={onZoomOut} disabled={state.scale <= ZOOM_MIN}><IconZoomOut /></button>
      <button class="zoom-btn" title="Reset zoom" onClick={onReset} disabled={disabled}><IconReset /></button>
    </div>
  );
}
