# Upgrading Did You Though?

## From 0.4 or 0.5.0

Keep your profile. You’ve already told this plugin what you find annoying. Once should be enough.

1. Let active turns finish. If you use the optional Mac card, run `node desktop/full-width.mjs remove` from the **old** package before replacing it.
2. Run `codex plugin remove did-you-though@did-you-though-local` and `codex plugin marketplace remove did-you-though-local`. Leave the data directory alone.
3. Extract the [new release](https://github.com/Akrabut/did-you-though/releases/latest) somewhere permanent, or update your Git checkout and rebuild. Follow the [installation instructions](README.md#install) to register it. If you use Full Width, [install the card](desktop/README.md#install-or-remove) from the new package and relaunch through Full Width.
4. Start a **fresh chat**, review the four hooks and send `did-you-though status`. An existing chat may still use the older hooks.

The plugin and marketplace IDs stay the same. Your settings, button counts, usage and preferences carry over. **That includes your choice to enable model review.** Skip setup if you’re keeping the same provider.

Coming from 0.4? The reviewer now asks for High effort for suggestions and confirmation. Older warnings may lack an introduction for a new chat. The card uses the original chat title when it can verify it.

## From Second Look 0.3

GitHub follows the rename to **Did You Though?** automatically. Codex uses marketplace and plugin IDs, so it sees two different plugins. Keep both and you’ll get a second opinion on your second opinion.

### 1. Retire the old hooks

Finish any turns using the old plugin. If you used a development build with the optional Full Width card, run `node desktop/full-width.mjs remove` from the **old** directory first. The public 0.3.0 build had text warnings only.

```sh
codex plugin remove second-look@second-look-local
codex plugin marketplace remove second-look-local
```

### 2. Decide whether to keep your settings

For a fresh start, skip this step. The new plugin starts with local checks only. Your old data stays on disk.

To keep your configuration, focus file, notes, counters and muted conversations, move the state directory **before starting the new plugin**. This carries over any previous permission to send excerpts to a reviewer. Check the provider and URL in your existing configuration first. The command below leaves both directories alone if the new one already exists.

```sh
home="${CODEX_HOME:-$HOME/.codex}"
if [ -d "$home/second-look" ] && [ ! -e "$home/did-you-though" ] && [ ! -L "$home/did-you-though" ]; then
    mv "$home/second-look" "$home/did-you-though"
fi
```

If both directories exist, keep them separate and review [the settings](INSPECTION.md#settings) before copying anything. To force local checks, set `DID_YOU_THOUGH_LOCAL_ONLY=1` in the environment that starts Codex. The old `SECOND_LOOK_LOCAL_ONLY` switch still suppresses model requests.

### 3. Prepare the new package

For a source checkout, you can update the Git remote in place.

```sh
git remote set-url origin https://github.com/Akrabut/did-you-though.git
git pull --ff-only
./build.sh
```

For a prebuilt release, extract it and open its directory. If you moved your data, you can run `./plugin/did-you-though import-usage` **before the first review**. It adds up the token counts that are still on disk. It won’t overwrite an existing total or recover expired records.

Old records kept only the last model per chat. If you switched models, take those cost estimates with a pinch of salt. The importer leaves missing models and ambiguous long requests unpriced.

### 4. Register the new plugin

Follow the [installation steps](README.md#install), review the four hook commands and start a fresh session. The new chat command is `did-you-though status`. Check that the reported review mode is the one you want. If you kept your configuration, there is no need to run setup again.
