> **Disclaimer:** this tool was written by AI.

# Logix Tidier

Lays out unpacked ProtoFlux (Logix) in [Resonite](https://resonite.com/) neatly and routes the wires around the panels with relays. You see a preview before anything changes, and you can undo it.

Windows only. It works from outside the game through ResoniteLink, so no mod loader is needed.

## Before you start

- You must be hosting the world, with ResoniteLink switched on (dash > Session tab).
- Unpack the Logix you want tidied.
- **Save your world.** Rewiring live Logix can crash it.

## How to use it

1. Download the zip from [Releases](https://github.com/Jaidendude/Logix-Tidier/releases) and unzip the whole folder somewhere (not inside Program Files).
2. Double-click `Tidy Logix.bat`.
3. Type your username (first time only) and part of the name of the slot holding the Logix. It finds your world by itself, and asks which one if several have ResoniteLink on.
4. Press Enter for tidy, check the preview in your browser (click it to zoom), then type `yes`.

If Windows asks about network access, allow it: that is how the tidier hears your world. Otherwise you can type the port yourself.

**Undo:** run it again, pick the same slot and type `undo`. This works until the world is reloaded. Backups are kept in `app\backups`.

## Good to know

- It adds relays, sometimes a lot of them: a 95-node setup got 278. Check the preview first.
- After a tidy it checks that every connection still ends in the same place, and tells you if any don't.
- It never searches other people's avatars.
- Built for Resonite 2026.12.17.1160. It is still new, so try it on a copy first.

See the [changelog](CHANGELOG.md) for what changed in each version.

## Building

Needs Node.js 24 or newer on Windows.

```
npm install
npm test
npm run build
```

The finished tool is put in `package\Logix Tidier`.

## Licence

Released under the [GNU General Public License v3.0](LICENSE), with one [additional permission](LICENSE-EXCEPTION.md): you may combine it with the elkjs library and share the result. If you share your own version, its source code must be available under the same licence. It comes with no warranty.

It uses these projects under their own licences:

- [elkjs](https://github.com/kieler/elkjs) works out the layout (EPL-2.0)
- [resolink-mcp](https://github.com/rassi0429/resolink-mcp) by rassi0429, for the ResoniteLink connection (MIT)
- [ws](https://github.com/websockets/ws) (MIT)
- [Node.js](https://nodejs.org/), included in the download (MIT and others)
