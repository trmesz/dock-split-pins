// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 trmesz
//
// Ubuntu Dock normally shows every pinned app before the separator. This lets
// some of them live after it, just before the Trash.
//
// Pins stay ordinary GNOME favorites: we only remember which of them belong on
// the right, so disabling the extension loses nothing.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as Dash from 'resource:///org/gnome/shell/ui/dash.js';
import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const KEY = 'favorite-apps';

const appOf = actor => actor.child?._delegate?.app;
const idOf = actor => appOf(actor).get_id();
const appItems = dash =>
    dash._box.get_children().filter(a => appOf(a) && !a.animatingOut);

export default class DockSplitPins extends Extension {
    enable() {
        this._statePath = GLib.build_filenamev(
            [GLib.get_user_config_dir(), 'dock-split-pins.json']);
        this._right = new Set(this._load());
        this._known = new Set(global.settings.get_strv(KEY));
        this._docks = new Map();
        this._favoritesId = global.settings.connect(
            `changed::${KEY}`, () => this._onFavoritesChanged());
        // Docks are rebuilt on monitor or settings changes.
        this._childAddedId = Main.layoutManager.uiGroup.connect(
            'child-added', (_, actor) => {
                if (actor.name === 'dashtodockContainer')
                    this._queueAttach();
            });
        this._queueAttach();
    }

    disable() {
        global.settings.disconnect(this._favoritesId);
        Main.layoutManager.uiGroup.disconnect(this._childAddedId);
        if (this._idleId)
            GLib.source_remove(this._idleId);
        this._idleId = 0;
        for (const [dash, {workId, destroyId}] of this._docks) {
            dash.disconnect(destroyId);
            delete dash._redisplay;
            delete dash.handleDragOver;
            delete dash.acceptDrop;
            delete dash._splitTarget;
            delete dash._splitLayout;
            dash._workId = workId;
            this._restoreOrder(dash);
            dash._queueRedisplay();
        }
        this._docks = null;
        this._right = null;
        this._known = null;
    }

    _load() {
        try {
            const [, bytes] = GLib.file_get_contents(this._statePath);
            const {right} = JSON.parse(new TextDecoder().decode(bytes));
            return Array.isArray(right) ? right : [];
        } catch {
            return []; // first run, or unreadable file
        }
    }

    _save() {
        try {
            GLib.file_set_contents(this._statePath,
                JSON.stringify({right: [...this._right]}));
        } catch (e) {
            console.error(`Dock Split Pins: cannot save: ${e.message}`);
        }
    }

    _onFavoritesChanged() {
        const ids = global.settings.get_strv(KEY);
        const appSystem = Shell.AppSystem.get_default();
        for (const id of ids) {
            // Pinned while running: it was shown on the right, so keep it there.
            const state = appSystem.lookup_app(id)?.state;
            if (!this._known.has(id) && state !== undefined &&
                state !== Shell.AppState.STOPPED)
                this._right.add(id);
        }
        for (const id of this._right) {
            if (!ids.includes(id))
                this._right.delete(id);
        }
        this._known = new Set(ids);
        this._save();
    }

    _queueAttach() {
        if (this._idleId)
            return;
        this._idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._idleId = 0;
            for (const actor of Main.layoutManager.uiGroup.get_children()) {
                if (actor.name === 'dashtodockContainer')
                    this._findDashes(actor);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _findDashes(actor) {
        if (actor._box && actor._dashContainer)
            this._attach(actor);
        else
            actor.get_children().forEach(child => this._findDashes(child));
    }

    _attach(dash) {
        if (this._docks.has(dash))
            return;

        const workId = dash._workId;
        dash._redisplay = () => {
            this._restoreOrder(dash);
            Object.getPrototypeOf(dash)._redisplay.call(dash);
            this._applySplit(dash);
        };
        dash.handleDragOver = source => this._dragOver(dash, source);
        dash.acceptDrop = source => this._drop(dash, source);
        dash._workId = Main.initializeDeferredWork(
            dash._box, () => dash._redisplay());

        const destroyId = dash.connect('destroy', () => this._docks?.delete(dash));
        this._docks.set(dash, {workId, destroyId});
        dash._queueRedisplay();
    }

    // Puts pinned icons back where the dock expects them before it redraws.
    _restoreOrder(dash) {
        const items = new Map(appItems(dash).map(i => [idOf(i), i]));
        AppFavorites.getAppFavorites().getFavorites()
            .map(app => items.get(app.get_id()))
            .filter(item => item)
            .forEach((item, index) => dash._box.set_child_at_index(item, index));
    }

    _applySplit(dash) {
        const box = dash._box;
        const favorites = AppFavorites.getAppFavorites().getFavoriteMap();
        const items = appItems(dash);
        const pinned = items.filter(i => idOf(i) in favorites);
        const right = pinned.filter(i => this._right.has(idOf(i)));
        const lastLeft = pinned.filter(i => !this._right.has(idOf(i))).pop();
        // Trash and mounted drives stay at the very end.
        const tail = items.find(i => appOf(i).location);

        for (const item of right) {
            if (tail)
                box.set_child_below_sibling(item, tail);
            else
                box.set_child_above_sibling(item, null);
        }

        // With no Trash and nothing else running the dock draws no separator.
        if (!dash._separator && right.length) {
            dash._separator = new St.Widget({
                style_class: 'dash-separator',
                x_align: dash._isHorizontal
                    ? Clutter.ActorAlign.FILL : Clutter.ActorAlign.CENTER,
                y_align: dash._isHorizontal
                    ? Clutter.ActorAlign.CENTER : Clutter.ActorAlign.FILL,
                width: dash._isHorizontal ? -1 : dash.iconSize,
                height: dash._isHorizontal ? dash.iconSize : -1,
            });
            box.add_child(dash._separator);
        }
        if (dash._separator) {
            if (lastLeft)
                box.set_child_above_sibling(dash._separator, lastLeft);
            else
                box.set_child_at_index(dash._separator, 0);
        }

        dash._updateNumberOverlay();
        box.queue_relayout();
    }

    _draggedApp(source) {
        const app = Dash.Dash.getAppFromSource(source);
        if (!app || app.is_window_backed() || app.location ||
            !global.settings.is_writable(KEY))
            return null;
        return app;
    }

    // Icon positions on screen. A centred dock shifts as soon as the drop
    // placeholder appears, so they are measured before that.
    _measure(dash) {
        const middle = actor => {
            const [x, y] = actor.get_transformed_position();
            const [width, height] = actor.get_transformed_size();
            return dash._isHorizontal ? x + width / 2 : y + height / 2;
        };
        return {
            separator: dash._separator ? middle(dash._separator) : null,
            icons: new Map(appItems(dash).map(i => [idOf(i), middle(i)])),
        };
    }

    // Where a drop under the pointer lands: which side, and before which icon.
    _target(dash, app) {
        const horizontal = dash._isHorizontal;
        const rtl = horizontal &&
            dash._box.get_text_direction() === Clutter.TextDirection.RTL;
        const [x, y] = global.get_pointer();
        const pointer = horizontal ? x : y;
        const past = position => rtl ? pointer < position : pointer > position;

        if (!dash._dragPlaceholder || !dash._splitLayout)
            dash._splitLayout = this._measure(dash);
        const layout = dash._splitLayout;

        const favorites = AppFavorites.getAppFavorites().getFavoriteMap();
        const items = appItems(dash);
        const pinned = items.filter(
            i => idOf(i) !== app.get_id() && idOf(i) in favorites);

        let right = false;
        if (layout.separator !== null) {
            let edge = layout.separator;
            // With no icon at all on the left, keep that zone reachable.
            if (!items.some(i => idOf(i) in favorites && !this._right.has(idOf(i))))
                edge += (rtl ? -1 : 1) * dash.iconSize / 2;
            right = past(edge);
        }

        const group = pinned.filter(i => this._right.has(idOf(i)) === right);
        const next = group.find(i => !past(layout.icons.get(idOf(i))));
        let sibling = next;
        if (!sibling) {
            sibling = right
                ? items.find(i => appOf(i).location)
                : dash._separator ?? items.find(i => !(idOf(i) in favorites));
        }
        return {right, before: next ? idOf(next) : null, sibling};
    }

    _dragOver(dash, source) {
        const app = this._draggedApp(source);
        if (!app)
            return DND.DragMotionResult.NO_DROP;

        const {right, before, sibling} = this._target(dash, app);
        const last = dash._splitTarget;
        if (dash._dragPlaceholder && last?.right === right && last.before === before)
            return DND.DragMotionResult.MOVE_DROP;

        const fadeIn = !dash._dragPlaceholder;
        dash._dragPlaceholder?.destroy();

        const placeholder = new Dash.DashItemContainer();
        placeholder.setChild(new St.Bin({style_class: 'placeholder'}));
        placeholder.child.set_width(dash.iconSize);
        placeholder.child.set_height(dash.iconSize / 2);

        const children = dash._box.get_children();
        const index = sibling ? children.indexOf(sibling) : children.length;
        dash._box.insert_child_at_index(placeholder, index);
        placeholder.show(fadeIn);

        dash._dragPlaceholder = placeholder;
        dash._dragPlaceholderPos = index;
        dash._splitTarget = {right, before};
        return DND.DragMotionResult.MOVE_DROP;
    }

    _drop(dash, source) {
        const app = this._draggedApp(source);
        if (!app)
            return false;

        const target = dash._splitTarget;
        if (!dash._dragPlaceholder || !target)
            return true;

        const id = app.get_id();
        const ids = global.settings.get_strv(KEY).filter(i => i !== id);
        let index = ids.indexOf(target.before);
        if (index < 0) {
            const group = ids.filter(i => this._right.has(i) === target.right);
            if (group.length)
                index = ids.indexOf(group.at(-1)) + 1;
            else
                index = target.right ? ids.length : 0;
        }
        ids.splice(index, 0, id);

        const laters = global.compositor.get_laters();
        laters.add(Meta.LaterType.BEFORE_REDRAW, () => {
            if (!this._docks)
                return GLib.SOURCE_REMOVE;
            if (target.right)
                this._right.add(id);
            else
                this._right.delete(id);
            this._known = new Set(ids);
            this._save();
            global.settings.set_strv(KEY, ids);
            // Changing side alone leaves the favorites list as it was.
            for (const dock of this._docks.keys())
                dock._queueRedisplay();
            return GLib.SOURCE_REMOVE;
        });
        return true;
    }
}
