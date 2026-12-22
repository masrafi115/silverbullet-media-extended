# silverbullet-media-extended

![Screenshot](assets/screenshot.webp)

A [SilverBullet](https://silverbullet.md) plug that renders an interactive media
slider / carousel inside fenced `silverbullet-media-extended` code blocks. Inspired by the
Obsidian [Media-Extended](https://github.com/aidenlx/media-extended) and [glechic/silverbullet-media-slider](https://github.com/glechic/silverbullet-media-slider/tree/main)
plugin.

## Features

- **Mixed media** — images, video, audio, and YouTube embeds; other files open as links
- **Thumbnails** — position top / bottom / left / right; collapsible with a toggle button
- **Captions** — overlay or below the media
- **Transitions** — fade, slide, zoom, slide-up, slide-down, flip, flip-vertical, rotate, blur, squeeze
- **Autoplay** — configurable slideshow speed
- **Navigation** — keyboard (arrow keys), touch swipe, and prev/next buttons (hidden for a single slide)
- **Zoom & pan** — click to zoom, drag to pan, +/-/reset buttons, Ctrl+scroll to zoom (images only)
- **Fullscreen** — iframe-aware fullscreen
- **Copy link** — copy the markdown wikilink for the current slide
- **Media timestamps** — insert the active HTML5 video/audio playback time at the editor cursor (Ctrl+Shift+T)
- **Frame capture** — save the current HTML5 video frame as PNG when browser CORS permits
- **SRT/VTT transcript** — paste a transcript and click cues to seek
- **Player pin** — visually mark the active player while working in the slider

## Usage

In any page, create a fenced `silverbullet-media-extended` code block:

````markdown
```silverbullet-media-extended
---
carouselShowThumbnails: true
thumbnailPosition: bottom
transitionEffect: fade
transitionDuration: 300
enhancedView: true
---
![[photo1.jpg|A sunrise]]
![[photo2.png|A calm lake]]
![[clip.mp4]]
![[song.mp3]]
```
````

Each line inside the block (after the optional YAML frontmatter) is one slide.

### Linking media

| Syntax | Description |
|--------|-------------|
| `![[path/to/file.png]]` | Wikilink (resolved against your space) |
| `![[file.png\|Caption text]]` | Wikilink with caption |
| `![alt](path/or/url)` | Markdown image syntax |
| `https://youtube.com/watch?v=...` | YouTube URL → embedded player |
| `https://example.com/file.mp4` | Remote URL (kind inferred from extension) |
| `![[file.xyz]]` | Unsupported type → renders as an "Open file" link |

Lines starting with `#` and stray `---` separators are ignored.

## Media Extended controls

For HTML5 video and audio slides, the player toolbar provides timestamp insertion, playback time, transcript cues, and (for video) PNG frame capture. The timestamp command inserts a Markdown link at the current editor cursor. For local media, the link uses a SilverBullet wikilink; remote media uses a `#t=` fragment.

Use **Transcript** to paste SRT or WebVTT text; parsed cues become seek buttons. Use **Ctrl+Shift+T** while the slider is active to insert the current timestamp. Browser cross-origin restrictions may prevent screenshots of remote media. YouTube embeds are not yet connected to the HTML5 timestamp controls. The **Pin** control is a visual marker inside the slider, not a floating player that survives page navigation.

## YAML options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `sliderId` | string | auto | Stable id for the slider instance |
| `carouselShowThumbnails` | bool | `true` | Show the thumbnail strip |
| `thumbnailPosition` | string | `bottom` | `top` / `bottom` / `left` / `right` |
| `captionMode` | string | `overlay` | `overlay` or `below` |
| `autoplay` | bool | `false` | Autoplay videos |
| `slideshowSpeed` | number | `0` | Seconds between slides; `0` disables |
| `width` | string | `100%` | CSS width |
| `height` | string | `380px` | CSS height |
| `transitionEffect` | string | `fade` | See list below |
| `transitionDuration` | number | `300` | Transition duration in milliseconds |
| `enhancedView` | bool | `true` | Show fullscreen + copy buttons; enable zoom/pan |
| `showThumbnailToggle` | bool | `true` | Show collapse/expand button on thumbnail strip |
| `thumbnailsCollapsedByDefault` | bool | `false` | Start with thumbnails collapsed |

**Transition effects:** `fade`, `slide`, `zoom`, `slide-up`, `slide-down`,
`flip`, `flip-vertical`, `rotate`, `blur`, `squeeze`.

## Install

Open your `PLUGS` note in SilverBullet and add:

```yaml
- github:masrafi115/silverbullet-media-extended/build/silverbullet-media-extended.plug.js
```

Then run the `Plugs: Update` command.

Or pin to the latest release:

```yaml
- ghr:masrafi115/silverbullet-media-extended
```

Alternatively, use the `Library: Install` command with the URL to this repo's `PLUG.md`:

```
https://github.com/masrafi115/silverbullet-media-extended/blob/master/PLUG.md
```

## Build

```sh
npm install
npm run build
```

Produces `build/silverbullet-media-extended.plug.js` via `plug-compile`.

## License

MIT
