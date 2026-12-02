# Testing the readout macros (MAC-54 / MAC-55 / MAC-56)

How to check the text-state readouts by hand: the value face, the **System Stats** action and the
**Now Playing** action. The matching checklist items are MC-16, AC-10 and AC-11.

Budget about ten minutes. Nothing here needs a phone, though step 6 is the one that proves the
point of the feature.

---

## Before you start

```bash
MACROTOUCH_DATA_DIR=/tmp/readout-test npm run electron:preview
```

That builds and then launches the packaged-style app. The `MACROTOUCH_DATA_DIR` matters: it keeps
the test screens out of your real `~/.macroTouch`. Delete `/tmp/readout-test` between runs for a
clean slate.

The automated checks cover the wire format but none of the drawing, so they do not replace the
steps below. They need a master running first, in a second terminal:

```bash
MACROTOUCH_DATA_DIR=/tmp/protocol-test npm run build:master && npm run start:master
MACROTOUCH_DATA_DIR=/tmp/protocol-test npm run test:protocol   # expect 76/76
```

---

## 1. The actions are in the picker

Tap an empty cell → **Create Macro** → open the **Action** dropdown.

- **System Stats** is listed under **System**.
- **Now Playing** is listed under **Media**.

On Linux without `playerctl` installed, Now Playing shows a "playerctl is not installed" warning
instead of being silently broken. That warning is correct behaviour, not a failure.

## 2. The editor switches to the value face

Pick **System Stats**. Two things should change:

- A **Stat** dropdown appears with `CPU`, `Memory`, `Battery`.
- The right-hand panel loses **Icon** and gains **Text**. There is no icon to choose — the reading
  is the face.

If you still see icon settings, the editor has not recognised the action as stateful.

## 3. Make four macros

Choose `CPU`, then repeat for `Memory` and `Battery`, then add one **Now Playing**. Name them and
save. All four show `–` on the editor grid.

**That dash is correct.** The editor never shows live readings — it does not subscribe to them.
Readings only appear on the runtime screen, the MacroPad window and a phone. This is the single
most confusing part of the feature, so check it here rather than filing a bug later.

## 4. Live readings

Open the **MacroPad** window (top right) or go to `/screen`.

| Macro | Expect |
| --- | --- |
| CPU | `16%` — blank for the first second or so, then a number |
| Memory | `18.4 / 24 GB` — used over installed |
| Battery | `93%`, or blank on a desktop with no battery |
| Now Playing | `Artist — Title`, or blank (see step 7) |

CPU being blank at first is deliberate: a percentage needs two samples, so the first read has
nothing to divide yet.

## 5. CPU actually tracks load

With the runtime screen open, give the machine some work:

```bash
yes > /dev/null &        # then: kill %1
```

The CPU figure should climb within a second or two and fall back after you kill it. On a many-core
machine one `yes` only moves it a few points — run one per core if you want a dramatic jump.

Memory should also drift by a tenth of a GB as you use the machine. If Memory sits pinned near your
total (`23.9 / 24 GB`) and never moves, that is the bug this was written to avoid — report it.

## 6. It works on a phone

This is the actual acceptance criterion for MAC-55. Open **Connect**, scan the QR code with a phone
on the same network, and open the screen. The same readings appear there and keep updating. Nothing
about the numbers is computed on the phone — the host measures, the phone draws.

## 7. Now Playing

**macOS.** Start a track in Music or Spotify. If the macro stays blank, the host app has not been
granted Automation access: **System Settings → Privacy & Security → Automation**, enable Music and
Spotify under MacroTouch. Granting it needs the prompt to have appeared at least once.

**Linux.** Any MPRIS player plus `playerctl`.

**Windows.** Always blank by design, with one "unsupported platform" line in the log.

Changing track should update the macro within a second or two. A track with no artist (a podcast)
shows just the title, with no stray dash.

## 8. Long values are ellipsised, short ones are not

The sizing is the easiest thing to get subtly wrong, so check both directions.

1. Edit the CPU macro and set **Before Value** to `Processor load is currently `.
2. On the runtime screen it should read `Processor load is …` — clipped with an ellipsis, **inside**
   the cell, not spilling over its edges or under the neighbouring macro.
3. Clear the prefix again. `16%` should be drawn **in full**, large, with no ellipsis.

A short value like `16%` or `93%` showing as `16…` is a regression. So is a long value running past
the cell border.

Then try **Text Size** → `Small` / `Medium` / `Large`: each is a fixed size and ellipsises the same
way. `Fit to cell` is the one that scales.

## 9. Tapping does nothing (on purpose)

Tap any of the four on the runtime screen. No music should start or stop, nothing should launch. The
reading may refresh a moment sooner than the next poll — that is the only effect. `execute` is a
deliberate no-op on both actions, so a mis-tap on a readout is harmless.

---

## Known limits

These are expected, not defects:

- Battery is blank on a machine without one, which looks the same as a failed read.
- Now Playing is always blank on Windows, and on macOS without Automation permission.
- The editor grid never shows live values.
- `multimediaControl`'s own Play/Pause and Mute readings are **not** bounded by a timeout the way
  Now Playing is, so a macOS player that stops answering Apple Events can leave `osascript`
  processes behind. Pre-existing, tracked separately — not something these tickets changed.
