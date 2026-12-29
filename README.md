# Dock Split Pins

Pin apps on **either side** of the Ubuntu Dock separator.

Ubuntu Dock keeps every pinned app before the separator. With this GNOME Shell
extension, some can sit after it, next to the Trash:

    [ Files ] [ Terminal ]  |  [ Settings ] [ Trash ]

- Drag an icon across the separator to move it to the other side.
- "Pin to Dash" on a running, unpinned app keeps it on the side where it is.
- Pins remain ordinary GNOME favorites. Disable the extension and they all show
  on the left again; nothing is lost.

## Requirements

GNOME Shell 50 with Ubuntu Dock. Other versions and docks are untested.

## Install

```bash
git clone https://github.com/trmesz/dock-split-pins \
  ~/.local/share/gnome-shell/extensions/dock-split-pins@trmesz.github.io
```

Log out and back in (needed on Wayland), then:

```bash
gnome-extensions enable dock-split-pins@trmesz.github.io
```

## Uninstall

```bash
gnome-extensions uninstall dock-split-pins@trmesz.github.io
```

The list of right-hand pins is stored in `~/.config/dock-split-pins.json`.

## How it works

The extension overrides the redraw and drag-and-drop methods of each dock
instance, and restores them when disabled. Because these are internal to Ubuntu
Dock and GNOME Shell, a major update can break it.

## License

Copyright (C) 2026 trmesz. GPL-2.0-or-later.

Parts are adapted from GNOME Shell and Ubuntu Dock (Dash to Dock), under the
same license.
